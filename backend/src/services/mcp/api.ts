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
  // The bytes of a media path, or null when it is larger than maxBytes.
  getMedia(path: string, maxBytes: number): Promise<Buffer | null>
}

export function createRestClient(request: FastifyRequest): RestClient {
  const send = async (method: 'GET' | 'HEAD', path: string, query?: Record<string, string>) => {
    const response = await request.server.inject({
      method,
      url: path,
      query,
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
        message = response.json().error
      } catch {
        // A HEAD response, or not JSON.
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
      return (await send('GET', path, Object.fromEntries(defined))).json()
    },
    async getMedia(path, maxBytes) {
      // inject() buffers the whole body, so ask for the size first.
      const { headers } = await send('HEAD', path)
      if (Number(headers['content-length'] ?? 0) > maxBytes) return null
      return (await send('GET', path)).rawPayload
    },
  }
}
