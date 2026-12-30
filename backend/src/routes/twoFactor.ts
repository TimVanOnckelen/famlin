import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import bcrypt from 'bcryptjs'
import { z } from 'zod'
import { prisma } from '../db.js'
import { getT } from '../i18n/index.js'
import { getAllSettings } from '../services/settings.js'
import { resolveBrandSettings } from '../services/branding/index.js'
import {
  TwoFactorError,
  enableTwoFactor,
  getTwoFactorStatus,
  otpauthUrl,
  regenerateRecoveryCodes,
  removeTwoFactor,
  startTwoFactorSetup,
  verifyTwoFactorCode,
} from '../services/twoFactor.js'

const passwordBody = z.object({ currentPassword: z.string().min(1).max(200) })
const codeBody = z.object({ code: z.string().trim().min(6).max(40) })
const passwordAndCodeBody = passwordBody.merge(codeBody)

// Self-service two-step verification (services/twoFactor.ts), mounted at
// /api/auth/2fa. Every route needs a signed-in session: an API token must
// never be able to switch a member's second step on or off.
export default async function twoFactorRoutes(fastify: FastifyInstance) {
  const guessLimit = { config: { rateLimit: { max: 10, timeWindow: '15 minutes' } } }

  function requireSession(request: FastifyRequest, reply: FastifyReply): boolean {
    if (request.authMethod === 'session') return false
    reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
    return true
  }

  // Sends the refusal itself and returns false unless `currentPassword` is
  // the caller's password. 403, never 401: a 401 would sign the app out.
  async function passwordConfirmed(request: FastifyRequest, reply: FastifyReply, password: string) {
    const t = getT(request)
    const user = await prisma.user.findUnique({ where: { id: request.user!.id }, select: { passwordHash: true } })
    if (!user?.passwordHash) {
      reply.status(400).send({ error: t('errors.noLocalPasswordSet'), code: 'noLocalPasswordSet' })
      return false
    }
    if (!(await bcrypt.compare(password, user.passwordHash))) {
      reply.status(403).send({ error: t('errors.currentPasswordIncorrect'), code: 'currentPasswordIncorrect' })
      return false
    }
    return true
  }

  // Sends the refusal itself and returns false unless `code` is a valid
  // sign-in or recovery code for the caller.
  async function codeConfirmed(request: FastifyRequest, reply: FastifyReply, code: string) {
    const t = getT(request)
    const check = await verifyTwoFactorCode(request.user!.id, code)
    if (check === 'ok') return true
    if (check === 'locked') reply.status(429).send({ error: t('errors.twoFactorLocked'), code: 'twoFactorLocked' })
    else reply.status(403).send({ error: t('errors.twoFactorInvalid'), code: 'twoFactorInvalid' })
    return false
  }

  function sendTwoFactorError(request: FastifyRequest, reply: FastifyReply, error: unknown) {
    if (!(error instanceof TwoFactorError)) throw error
    return reply.status(409).send({ error: getT(request)(`errors.${error.code}`), code: error.code })
  }

  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const user = await prisma.user.findUnique({ where: { id: request.user!.id }, select: { passwordHash: true } })
    // `available`: it guards the password sign-in, so an account without a
    // password (identity provider only) has nothing to protect with it.
    return { available: !!user?.passwordHash, ...(await getTwoFactorStatus(request.user!.id)) }
  })

  // Step 1: a new secret to add to the authenticator app. Nothing is
  // protected yet; POST /enable with a code from the app turns it on.
  fastify.post('/setup', { preHandler: [fastify.authenticate], ...guessLimit }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const { currentPassword } = passwordBody.parse(request.body)
    if (!(await passwordConfirmed(request, reply, currentPassword))) return
    try {
      const { secret } = await startTwoFactorSetup(request.user!.id)
      const issuer = resolveBrandSettings(await getAllSettings()).name || 'Famlin'
      return { secret, otpauthUrl: otpauthUrl(secret, request.user!.email, issuer) }
    } catch (error) {
      return sendTwoFactorError(request, reply, error)
    }
  })

  // Step 2: confirm with a code. Answers the recovery codes, this once.
  fastify.post('/enable', { preHandler: [fastify.authenticate], ...guessLimit }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const { code } = codeBody.parse(request.body)
    try {
      const recoveryCodes = await enableTwoFactor(request.user!.id, code)
      if (!recoveryCodes) {
        return reply.status(403).send({ error: getT(request)('errors.twoFactorInvalid'), code: 'twoFactorInvalid' })
      }
      return { enabled: true, recoveryCodes }
    } catch (error) {
      return sendTwoFactorError(request, reply, error)
    }
  })

  fastify.post('/recovery-codes', { preHandler: [fastify.authenticate], ...guessLimit }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const { currentPassword, code } = passwordAndCodeBody.parse(request.body)
    if (!(await passwordConfirmed(request, reply, currentPassword))) return
    try {
      if (!(await getTwoFactorStatus(request.user!.id)).enabled) throw new TwoFactorError('twoFactorNotEnabled')
      if (!(await codeConfirmed(request, reply, code))) return
      return { recoveryCodes: await regenerateRecoveryCodes(request.user!.id) }
    } catch (error) {
      return sendTwoFactorError(request, reply, error)
    }
  })

  // Turning it off takes the password and a code: a session left open on a
  // shared computer must not be enough to remove the second step.
  fastify.post('/disable', { preHandler: [fastify.authenticate], ...guessLimit }, async (request, reply) => {
    if (requireSession(request, reply)) return
    const { currentPassword, code } = passwordAndCodeBody.parse(request.body)
    if (!(await passwordConfirmed(request, reply, currentPassword))) return
    if (!(await getTwoFactorStatus(request.user!.id)).enabled) {
      // Nothing to protect yet: this only discards an unfinished setup.
      await removeTwoFactor(request.user!.id)
      return { enabled: false }
    }
    if (!(await codeConfirmed(request, reply, code))) return
    await removeTwoFactor(request.user!.id)
    return { enabled: false }
  })
}
