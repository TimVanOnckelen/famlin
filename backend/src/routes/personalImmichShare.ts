import type { FastifyInstance, FastifyPluginAsync } from 'fastify'
import { z } from 'zod'
import { connectionDto } from '../services/personalImmich/connection.js'
import { startDisconnect, startPersonalImmichDisconnectWorker } from '../services/personalImmich/disconnect.js'
import {
  requirePersonalImmichEnabled,
  requirePersonalImmichSession,
  sendPersonalImmichError,
} from '../services/personalImmich/http.js'
import { IMMICH_UUID_RE } from '../services/personalImmich/library.js'
import { sharePersonalAssets } from '../services/personalImmich/share.js'

// Sharing from a member's own Immich library, and disconnecting it (issue
// #660). Browsing and connecting live in personalImmich.ts.

const shareBodySchema = z.object({
  assetIds: z
    .array(z.string().regex(IMMICH_UUID_RE))
    .min(1)
    .max(50)
    .refine((ids) => new Set(ids).size === ids.length),
})

const disconnectBodySchema = z.object({
  sharedMedia: z.enum(['keep', 'remove']),
  skipFailed: z.boolean().default(false),
})

const personalImmichShareRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  let stopWorker: (() => Promise<void>) | undefined
  fastify.addHook('onReady', async () => {
    stopWorker = startPersonalImmichDisconnectWorker(fastify.log)
  })
  fastify.addHook('onClose', async () => {
    await stopWorker?.()
  })

  fastify.post(
    '/share',
    { preHandler: [fastify.authenticate], config: { rateLimit: { max: 60, timeWindow: '10 minutes' } } },
    async (request, reply) => {
      if (requirePersonalImmichSession(request, reply)) return
      if (await requirePersonalImmichEnabled(request, reply)) return
      const { assetIds } = shareBodySchema.parse(request.body)
      try {
        return { items: await sharePersonalAssets(request.user!.id, assetIds) }
      } catch (err) {
        if (sendPersonalImmichError(request, reply, err)) return reply
        throw err
      }
    }
  )

  // Works with the admin switch off: a member can always leave.
  fastify.post('/connection/disconnect', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    const { sharedMedia, skipFailed } = disconnectBodySchema.parse(request.body)
    try {
      await startDisconnect(request.user!.id, sharedMedia, skipFailed)
    } catch (err) {
      if (sendPersonalImmichError(request, reply, err)) return reply
      throw err
    }
    return connectionDto(request.user!.id)
  })
}

export default personalImmichShareRoutes
