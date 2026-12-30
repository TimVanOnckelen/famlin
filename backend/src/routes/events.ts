import { FastifyInstance } from 'fastify'
import type { OutgoingHttpHeaders } from 'http'
import { openRealtimeStream, type RealtimeEvent } from '../services/realtime.js'

// A comment line every so often keeps proxies from closing an idle stream.
const HEARTBEAT_MS = 25_000
// The session is checked when the stream opens. Closing it after a while
// makes the app reconnect, so a revoked session or deleted account stops
// receiving signals within this long.
export const STREAM_MAX_AGE_MS = 30 * 60_000

// GET /api/events — a Server-Sent Events stream of content-free signals
// (services/realtime.ts) telling an open app which lists to reload.
export default async function eventRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const raw = reply.raw
    let closed = false
    let unsubscribe = () => {}

    const write = (chunk: string) => {
      if (!closed) raw.write(chunk)
    }
    const close = () => {
      if (closed) return
      closed = true
      clearInterval(heartbeat)
      clearTimeout(maxAge)
      unsubscribe()
      raw.end()
    }

    // Hijacked: Fastify sends nothing more, so the headers its hooks already
    // set on the reply (CORS, security headers) are copied over by hand.
    reply.hijack()
    raw.writeHead(200, {
      ...(reply.getHeaders() as OutgoingHttpHeaders),
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      // nginx buffers proxied responses by default, which would hold every
      // signal back until the stream closes.
      'X-Accel-Buffering': 'no',
    })
    write('retry: 5000\n\nevent: ready\ndata: {}\n\n')

    const heartbeat = setInterval(() => write(': ping\n\n'), HEARTBEAT_MS)
    const maxAge = setTimeout(close, STREAM_MAX_AGE_MS)
    unsubscribe = openRealtimeStream(request.user!.id, {
      send: (event: RealtimeEvent) => write(`event: notification\ndata: ${JSON.stringify(event)}\n\n`),
      close,
    })
    request.raw.on('close', close)
  })
}
