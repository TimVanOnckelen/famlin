import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server'
import { prisma } from '../db.js'
import { getT } from '../i18n/index.js'
import { createUserToken } from '../plugins/auth.js'
import { getAllSettings } from '../services/settings.js'
import { sanitizeUser } from '../services/users.js'
import { createOidcHandoff } from '../services/oidcHandoff.js'
import {
  PasskeyError,
  activePasskeyOrigin,
  deletePasskey,
  finishPasskeyLogin,
  finishPasskeyRegistration,
  listPasskeys,
  startPasskeyLogin,
  startPasskeyRegistration,
} from '../services/passkeys.js'

// What the browser's WebAuthn call returned. Its inner structure is checked
// by the verification itself; here it only has to be a bounded object.
const credentialResponse = z
  .object({ id: z.string().min(1).max(1024), rawId: z.string().max(1024), response: z.record(z.string(), z.unknown()) })
  .passthrough()
const registerOptionsBody = z.object({ currentPassword: z.string().max(200).optional() })
const registerVerifyBody = z.object({
  challengeId: z.string().min(1).max(64),
  response: credentialResponse,
  name: z.string().trim().min(1).max(60),
})
const loginVerifyBody = z.object({
  challengeId: z.string().min(1).max(64),
  response: credentialResponse,
  // The mobile app signs in through the system browser (web's
  // /mobile-passkey page): it gets a one-time code to redeem at
  // POST /api/auth/oidc/mobile-handoff instead of the session itself, which
  // must not travel in a famlin:// link.
  handoff: z.boolean().optional(),
})

const STATUS: Record<PasskeyError['code'], number> = {
  passkeysDisabled: 403,
  passkeyChallengeExpired: 400,
  passkeyFailed: 401,
  passkeyLimit: 409,
  passkeyExists: 409,
}

// Passkey sign-in and a member's own passkeys, mounted at /api/auth/passkeys.
export default async function passkeyRoutes(fastify: FastifyInstance) {
  const limited = { config: { rateLimit: { max: 20, timeWindow: '15 minutes' } } }

  function sendPasskeyError(request: FastifyRequest, reply: FastifyReply, error: unknown) {
    if (!(error instanceof PasskeyError)) throw error
    return reply.status(STATUS[error.code]).send({ error: getT(request)(`errors.${error.code}`), code: error.code })
  }

  // Sends the refusal itself and returns null while the admin has passkeys
  // switched off (or the server address can no longer carry them).
  async function requireEnabled(request: FastifyRequest, reply: FastifyReply) {
    const settings = await getAllSettings()
    const at = activePasskeyOrigin(settings)
    if (!at) sendPasskeyError(request, reply, new PasskeyError('passkeysDisabled'))
    return at ? { settings, at } : null
  }

  function requireSession(request: FastifyRequest, reply: FastifyReply): boolean {
    if (request.authMethod === 'session') return false
    reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
    return true
  }

  // Public: tells a sign-in screen whether to offer "Sign in with a passkey",
  // and at which address passkeys work (the browser refuses them anywhere
  // else, so a page served from another address hides the button, and the
  // mobile app opens its browser detour there).
  fastify.get('/config', async () => {
    const at = activePasskeyOrigin(await getAllSettings())
    return at ? { enabled: true, origin: at.origin } : { enabled: false }
  })

  fastify.post('/login/options', limited, async (request, reply) => {
    const enabled = await requireEnabled(request, reply)
    if (!enabled) return
    return startPasskeyLogin(enabled.at)
  })

  fastify.post('/login/verify', limited, async (request, reply) => {
    const enabled = await requireEnabled(request, reply)
    if (!enabled) return
    const body = loginVerifyBody.parse(request.body)
    try {
      const user = await finishPasskeyLogin({
        challengeId: body.challengeId,
        response: body.response as unknown as AuthenticationResponseJSON,
        at: enabled.at,
      })
      const result = {
        token: await createUserToken({
          id: user.id,
          email: user.email,
          name: user.name,
          isAdmin: user.isAdmin,
          tokenVersion: user.tokenVersion,
        }),
        user: sanitizeUser(user),
      }
      return body.handoff ? { handoff: createOidcHandoff(result) } : result
    } catch (error) {
      return sendPasskeyError(request, reply, error)
    }
  })

  // The member's own passkeys. Listed even while the setting is off, so they
  // can still be removed.
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const at = activePasskeyOrigin(await getAllSettings())
    return { enabled: !!at, items: await listPasskeys(request.user!.id, at) }
  })

  fastify.post('/register/options', { preHandler: [fastify.authenticate], ...limited }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const enabled = await requireEnabled(request, reply)
    if (!enabled) return
    const { currentPassword } = registerOptionsBody.parse(request.body ?? {})
    const user = await prisma.user.findUnique({ where: { id: request.user!.id } })
    if (!user) return reply.status(401).send({ error: getT(request)('errors.unauthorized') })
    // A passkey is a lasting way in, so a session left open somewhere is not
    // enough to add one: an account with a password confirms it first. 403,
    // never 401, which would sign the app out.
    if (user.passwordHash && !(currentPassword && (await bcrypt.compare(currentPassword, user.passwordHash)))) {
      return reply
        .status(403)
        .send({ error: getT(request)('errors.currentPasswordIncorrect'), code: 'currentPasswordIncorrect' })
    }
    try {
      return await startPasskeyRegistration(user, enabled.settings, enabled.at)
    } catch (error) {
      return sendPasskeyError(request, reply, error)
    }
  })

  fastify.post('/register/verify', { preHandler: [fastify.authenticate], ...limited }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const enabled = await requireEnabled(request, reply)
    if (!enabled) return
    const body = registerVerifyBody.parse(request.body)
    try {
      await finishPasskeyRegistration({
        userId: request.user!.id,
        challengeId: body.challengeId,
        response: body.response as unknown as RegistrationResponseJSON,
        name: body.name,
        at: enabled.at,
      })
      return { enabled: true, items: await listPasskeys(request.user!.id, enabled.at) }
    } catch (error) {
      return sendPasskeyError(request, reply, error)
    }
  })

  fastify.delete('/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const { id } = request.params as { id: string }
    if (!(await deletePasskey(request.user!.id, id))) {
      return reply.status(404).send({ error: getT(request)('errors.notFound') })
    }
    return { success: true }
  })
}
