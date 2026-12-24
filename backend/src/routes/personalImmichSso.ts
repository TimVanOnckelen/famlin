import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { getT } from '../i18n/index.js'
import { getBranding } from '../services/branding/index.js'
import { connectionDto } from '../services/personalImmich/connection.js'
import { getPersonalImmichServer } from '../services/personalImmich/credentials.js'
import { requirePersonalImmichSession, sendPersonalImmichError } from '../services/personalImmich/http.js'
import {
  finishPersonalImmichSso,
  openSsoState,
  sealSsoResult,
  startPersonalImmichSso,
} from '../services/personalImmich/sso.js'
import { getAllSettings, getSetting } from '../services/settings.js'
import { escapeHtml, htmlPage } from '../utils/html-page.js'
import { getPublicOrigin } from '../utils/publicOrigin.js'

// "Connect with SSO" for a member's own Immich account (issue #660).

const startBodySchema = z.object({ platform: z.enum(['web', 'mobile']) })
const finishBodySchema = z.object({ query: z.string().min(1).max(10_000) })

const limit = (max: number) => ({ config: { rateLimit: { max, timeWindow: '15 minutes' } } })

async function requireSsoAvailable(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if ((await getPersonalImmichServer()).ssoAvailable) return false
  reply.status(403).send({ error: getT(request)('errors.personalImmichDisabled'), code: 'personalImmichDisabled' })
  return true
}

const personalImmichSsoRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const authenticated = { ...limit(60), preHandler: [fastify.authenticate] }

  fastify.post('/connection/sso/start', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requireSsoAvailable(request, reply)) return
    const { platform } = startBodySchema.parse(request.body)
    const { publicUrl } = await getAllSettings()
    try {
      return await startPersonalImmichSso(request.user!.id, platform, publicUrl || getPublicOrigin(request))
    } catch (err) {
      if (sendPersonalImmichError(request, reply, err)) return reply
      throw err
    }
  })

  fastify.post('/connection/sso/finish', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requireSsoAvailable(request, reply)) return
    const { query } = finishBodySchema.parse(request.body)
    try {
      await finishPersonalImmichSso(request.user!.id, query)
    } catch (err) {
      if (sendPersonalImmichError(request, reply, err)) return reply
      throw err
    }
    return connectionDto(request.user!.id)
  })

  // Public: the identity provider sends the browser here without a session.
  fastify.get('/sso/callback', limit(60), async (request, reply) => {
    reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer')
    const query = request.query as Record<string, unknown>
    const state = typeof query.state === 'string' ? openSsoState(query.state) : null
    if (!state) {
      const [lang, branding] = await Promise.all([getSetting('defaultLanguage'), getBranding()])
      const message = escapeHtml(getT(request)('errors.immichSsoExpired'))
      reply.status(400).type('text/html')
      return htmlPage(lang, 'Famlin', `<p>${message}</p>`, branding)
    }
    // Never acts on it itself: the member's own session has to finish.
    const params = new URLSearchParams(
      typeof query.error === 'string' ? { error: query.error } : { result: sealSsoResult(query) }
    )
    // Relative for web: the callback already runs on the origin to return to,
    // so there is no address to tamper with. A fragment stays out of logs.
    return reply.redirect(
      state.platform === 'mobile' ? `famlin://immich-sso?${params}` : `/profile#immich-sso?${params}`
    )
  })
}

export default personalImmichSsoRoutes
