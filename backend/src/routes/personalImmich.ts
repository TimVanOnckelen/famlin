import { Readable } from 'stream'
import type { FastifyInstance, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'
import { getT } from '../i18n/index.js'
import { authenticateMediaRequest, authenticateSessionMediaRequest } from '../plugins/auth.js'
import { API_TOKEN_PREFIX } from '../services/apiTokens.js'
import { withPersonalCreds } from '../services/personalImmich/credentials.js'
import { connectionDto, connectPersonalImmich, testPersonalKey } from '../services/personalImmich/connection.js'
import type { PersonalImmichPhoto } from '../services/personalImmich/dto.js'
import {
  requirePersonalCreds,
  requirePersonalImmichEnabled,
  requirePersonalImmichSession,
  sendPersonalImmichError,
} from '../services/personalImmich/http.js'
import {
  IMMICH_UUID_RE,
  InvalidCursorError,
  listPersonalAlbumAssets,
  listPersonalAlbums,
  listPersonalTimeline,
  personalImmichRequest,
  personalImmichTimeouts,
  type PersonalAsset,
  type PersonalAssetPage,
} from '../services/personalImmich/library.js'
import { MediaProviderError } from '../services/media/types.js'

// A member's own Immich account (issue #660): connect it and browse it.
// Everything works on the caller's own library with the caller's own key.
// POST /share and /connection/disconnect live in personalImmichShare.ts.

const keyBodySchema = z.object({
  apiKey: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .regex(/^[\x21-\x7e]+$/),
})

const pageQuerySchema = z.object({
  cursor: z.string().max(8000).optional(),
  take: z.coerce.number().int().min(1).max(100).default(60),
  favorites: z.enum(['true', 'false']).optional(),
})

const ASSET_ROUTE_PREFIX = '/api/personal-immich/assets'

const thumbnailPath = (assetId: string) => `${ASSET_ROUTE_PREFIX}/${assetId}/thumbnail.jpg`

function toPhoto(asset: PersonalAsset): PersonalImmichPhoto {
  return {
    assetId: asset.id,
    type: asset.type,
    takenAt: asset.takenAt,
    width: asset.width,
    height: asset.height,
    durationSeconds: asset.durationSeconds,
    thumbnailUrl: thumbnailPath(asset.id),
    previewUrl: `${ASSET_ROUTE_PREFIX}/${asset.id}/preview.jpg`,
    videoUrl: asset.type === 'VIDEO' ? `${ASSET_ROUTE_PREFIX}/${asset.id}/video.mp4` : null,
  }
}

const toPhotoPage = (page: PersonalAssetPage) => ({
  items: page.items.filter((asset) => IMMICH_UUID_RE.test(asset.id)).map(toPhoto),
  nextCursor: page.nextCursor,
})

const IMAGE_TYPES = ['image/jpeg', 'image/webp', 'image/png', 'image/avif']
const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v']

const ASSET_FILES: Record<string, { path: string; types: string[]; cacheControl: string }> = {
  'thumbnail.jpg': { path: 'thumbnail?size=thumbnail', types: IMAGE_TYPES, cacheControl: 'private, max-age=86400' },
  'preview.jpg': { path: 'thumbnail?size=preview', types: IMAGE_TYPES, cacheControl: 'private, max-age=86400' },
  'video.mp4': { path: 'video/playback', types: VIDEO_TYPES, cacheControl: 'private, max-age=0' },
}

function sendError(request: FastifyRequest, reply: FastifyReply, err: unknown) {
  if (err instanceof InvalidCursorError) {
    return reply.status(400).send({ error: getT(request)('errors.validationFailed') })
  }
  if (sendPersonalImmichError(request, reply, err)) return reply
  throw err
}

const notFound = (request: FastifyRequest, reply: FastifyReply) =>
  reply.status(404).send({ error: getT(request)('errors.notFound') })

const personalImmichRoutes: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  const authenticated = { preHandler: [fastify.authenticate] }

  fastify.get('/connection', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    return connectionDto(request.user!.id)
  })

  fastify.post('/connection/test', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requirePersonalImmichEnabled(request, reply)) return
    return testPersonalKey(keyBodySchema.parse(request.body).apiKey)
  })

  fastify.put('/connection', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requirePersonalImmichEnabled(request, reply)) return
    const { apiKey } = keyBodySchema.parse(request.body)
    try {
      await connectPersonalImmich(request.user!.id, apiKey)
    } catch (err) {
      return sendError(request, reply, err)
    }
    return connectionDto(request.user!.id)
  })

  fastify.get('/timeline', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requirePersonalImmichEnabled(request, reply)) return
    const query = pageQuerySchema.parse(request.query)
    try {
      const own = await requirePersonalCreds(request.user!.id)
      const page = await withPersonalCreds(own, (creds) =>
        listPersonalTimeline(creds, {
          immichUserId: own.connection.immichUserId,
          favorites: query.favorites === 'true',
          take: query.take,
          cursor: query.cursor,
        })
      )
      return toPhotoPage(page)
    } catch (err) {
      return sendError(request, reply, err)
    }
  })

  fastify.get('/albums', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requirePersonalImmichEnabled(request, reply)) return
    try {
      const own = await requirePersonalCreds(request.user!.id)
      const albums = await withPersonalCreds(own, (creds) => listPersonalAlbums(creds, own.connection.immichUserId))
      return albums.map(({ thumbnailAssetId, ...album }) => ({
        ...album,
        thumbnailUrl: thumbnailAssetId ? thumbnailPath(thumbnailAssetId) : null,
      }))
    } catch (err) {
      return sendError(request, reply, err)
    }
  })

  fastify.get('/albums/:albumId/photos', authenticated, async (request, reply) => {
    if (requirePersonalImmichSession(request, reply)) return
    if (await requirePersonalImmichEnabled(request, reply)) return
    const { albumId } = request.params as { albumId: string }
    const query = pageQuerySchema.parse(request.query)
    try {
      const own = await requirePersonalCreds(request.user!.id)
      const page = await withPersonalCreds(own, (creds) =>
        listPersonalAlbumAssets(creds, albumId, { take: query.take, cursor: query.cursor })
      )
      return page ? toPhotoPage(page) : notFound(request, reply)
    } catch (err) {
      return sendError(request, reply, err)
    }
  })

  // Loaded by <Image>/<Video>, so a media token is accepted, but only one a
  // signed-in session asked for. No rate limit, like /uploads/*: a grid asks
  // for hundreds of thumbnails at once.
  fastify.get('/assets/:assetId/:file', { config: { rateLimit: false } }, async (request, reply) => {
    const t = getT(request)
    const userId = await authenticateSessionMediaRequest(request)
    if (!userId) {
      const isToken =
        request.headers.authorization?.startsWith(`Bearer ${API_TOKEN_PREFIX}`) ||
        (await authenticateMediaRequest(request)) !== null
      return isToken
        ? reply.status(403).send({ error: t('errors.sessionRequired') })
        : reply.status(401).send({ error: t('errors.unauthorized') })
    }
    if (await requirePersonalImmichEnabled(request, reply)) return

    const { assetId, file } = request.params as { assetId: string; file: string }
    const target = Object.hasOwn(ASSET_FILES, file) ? ASSET_FILES[file] : null
    if (!target || !IMMICH_UUID_RE.test(assetId)) return notFound(request, reply)

    // Stop pulling from Immich once the client is gone.
    const abort = new AbortController()
    reply.raw.once('close', () => abort.abort())

    try {
      const own = await requirePersonalCreds(userId)
      const range = file === 'video.mp4' ? request.headers.range : undefined
      const res = await withPersonalCreds(own, (creds) =>
        personalImmichRequest(`/assets/${assetId}/${target.path}`, creds, {
          headers: { Accept: '*/*', ...(range ? { Range: range } : {}) },
          signal: abort.signal,
          ...(file === 'video.mp4' ? { headersOnly: true } : { timeoutMs: personalImmichTimeouts.previewMs }),
        })
      )
      const contentType = res.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? ''
      const usable = res.ok && !!res.body && target.types.includes(contentType)
      if (!usable) {
        await res.body?.cancel()
        if (res.status === 416) return reply.status(416).send()
        // Immich answers 400 for an asset this key can't read.
        if (res.ok || res.status === 400 || res.status === 404) return notFound(request, reply)
        throw new MediaProviderError('immich', 'unreachable')
      }

      reply.status(res.status)
      reply.header('content-type', contentType)
      reply.header('x-content-type-options', 'nosniff')
      reply.header('cache-control', target.cacheControl)
      for (const name of ['content-range', 'accept-ranges']) {
        const value = res.headers.get(name)
        if (value) reply.header(name, value)
      }
      // fetch decompresses transparently, which makes the length wrong.
      const length = res.headers.get('content-length')
      if (length && !res.headers.get('content-encoding')) reply.header('content-length', length)

      const stream = Readable.fromWeb(res.body as import('stream/web').ReadableStream)
      stream.on('error', (err) => {
        if (!abort.signal.aborted) request.log.warn({ err }, 'personal Immich stream failed')
      })
      return reply.send(stream)
    } catch (err) {
      return sendError(request, reply, err)
    }
  })
}

export default personalImmichRoutes
