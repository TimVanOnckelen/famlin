import { Readable } from 'node:stream'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { openLiveAsset, type LiveAsset } from './live.js'

const VIDEO_TYPES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-m4v']
// Never svg or html: these are served from Famlin's own origin.
const ORIGINAL_TYPES = [
  ...VIDEO_TYPES,
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/tiff',
  'image/heic',
  'image/heif',
]

export function originalContentType(type: string | null | undefined): string {
  const bare = type?.split(';')[0].trim().toLowerCase() ?? ''
  return ORIGINAL_TYPES.includes(bare) ? bare : 'application/octet-stream'
}

export function attachmentDisposition(filename: string): string {
  const ascii = filename.replace(/[^\x20-\x7e]|["\\]/g, '_')
  // The Buffer round trip replaces a lone surrogate, which would make
  // encodeURIComponent throw.
  const encoded = encodeURIComponent(Buffer.from(filename).toString()).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

// Streams a shared asset from Immich into `reply`, relaying Range. False,
// without touching `reply`, when it can't be served.
export async function sendLiveAsset(
  request: FastifyRequest,
  reply: FastifyReply,
  assetKey: string,
  kind: 'playback' | 'original'
): Promise<boolean> {
  // Stop pulling from Immich once the client is gone.
  const abort = new AbortController()
  reply.raw.once('close', () => abort.abort())
  const head = request.method === 'HEAD'
  const range = head ? undefined : request.headers.range
  const live: LiveAsset | null = await openLiveAsset(assetKey, kind, range, abort.signal)
  if (!live) return false

  const { response, asset } = live
  const upstream = response.headers.get('content-type')
  let contentType: string
  if (kind === 'original') {
    contentType = originalContentType(upstream ?? asset.originalMimeType)
  } else {
    contentType = upstream?.split(';')[0].trim().toLowerCase() ?? ''
    if (response.ok && !VIDEO_TYPES.includes(contentType)) {
      await response.body?.cancel()
      return false
    }
  }

  reply.header('cache-control', 'private, no-store')
  reply.header('x-content-type-options', 'nosniff')
  if (response.status === 416) {
    await response.body?.cancel()
    const contentRange = response.headers.get('content-range')
    if (contentRange) reply.header('content-range', contentRange)
    await reply.status(416).send()
    return true
  }
  reply.status(response.status)
  reply.header('content-type', contentType)
  if (kind === 'original')
    reply.header('content-disposition', attachmentDisposition(asset.originalFileName || 'original'))
  for (const name of ['content-range', 'accept-ranges']) {
    const value = response.headers.get(name)
    if (value) reply.header(name, value)
  }
  // fetch decompresses transparently, which makes the length wrong.
  const length = response.headers.get('content-length')
  if (length && !response.headers.get('content-encoding')) reply.header('content-length', length)

  if (head || !response.body) {
    await response.body?.cancel()
    // An empty stream keeps Content-Length on a HEAD reply.
    await reply.send(Readable.from([]))
    return true
  }
  const stream = Readable.fromWeb(response.body as import('stream/web').ReadableStream)
  stream.on('error', (err) => {
    if (!abort.signal.aborted) request.log.warn({ err }, 'personal Immich stream failed')
  })
  await reply.send(stream)
  return true
}
