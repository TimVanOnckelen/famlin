import { text } from 'stream/consumers'
import type { FastifyRequest } from 'fastify'

// How MCP tools reach family data: by calling this server's own REST routes
// in-process, with the token the MCP request came with. Authentication, group
// and circle checks, the read-only modes, rate limits and validation are then
// the REST API's own, and can't drift from it.

// A failure the assistant may read: a refusal from the REST API (in
// English and safe) or a tool's own message. Anything else is logged and
// reported as a generic failure, see tools.ts.
export class McpToolError extends Error {}

export interface RestClient {
  get<T>(path: string, query?: Record<string, string | number | undefined>): Promise<T>
  // A change. The REST route decides again, for this token, whether it is
  // allowed: a read-only token and READ_ONLY mode are refused there.
  post<T>(path: string, body?: object): Promise<T>
  // The bytes of a media path, or null when it is larger than maxBytes.
  getMedia(path: string, maxBytes: number): Promise<Buffer | null>
}

export function createRestClient(request: FastifyRequest): RestClient {
  const send = async (
    path: string,
    {
      query,
      body,
      payloadAsStream = false,
    }: { query?: Record<string, string>; body?: object; payloadAsStream?: boolean }
  ) => {
    const method = body ? 'POST' : 'GET'
    const response = await request.server.inject({
      method,
      payloadAsStream,
      url: path,
      query,
      payload: body,
      headers: {
        authorization: request.headers.authorization,
        // Tool answers are English only. A translated refusal would also tell a
        // missing post apart from a hidden one (loadPost in tools.ts).
        'accept-language': 'en',
      },
      // Rate limits are per address: without this every assistant would share
      // the in-process default, 127.0.0.1.
      remoteAddress: request.ip,
    })
    if (response.statusCode >= 500 && response.statusCode !== 503) {
      throw new Error(`${method} ${path} answered ${response.statusCode}`)
    }
    if (response.statusCode >= 400) {
      let message: unknown
      try {
        message = (payloadAsStream ? JSON.parse(await text(response.stream())) : response.json()).error
      } catch {
        // Not JSON.
      }
      throw new McpToolError(typeof message === 'string' ? message : `Refused (${response.statusCode})`)
    }
    return response
  }

  return {
    async get(path, query = {}) {
      const defined = Object.entries(query).flatMap(([key, value]) =>
        value === undefined ? [] : [[key, String(value)] as const]
      )
      return (await send(path, { query: Object.fromEntries(defined) })).json()
    },
    async post(path, body = {}) {
      return (await send(path, { body })).json()
    },
    async getMedia(path, maxBytes) {
      // Counted while reading: a proxied photo may come without a length.
      const stream = (await send(path, { payloadAsStream: true })).stream()
      const chunks: Buffer[] = []
      let size = 0
      for await (const chunk of stream) {
        size += chunk.length
        // Leaving the loop destroys the stream.
        if (size > maxBytes) return null
        chunks.push(chunk)
      }
      return Buffer.concat(chunks)
    },
  }
}
