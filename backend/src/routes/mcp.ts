import type { FastifyInstance } from 'fastify'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { getT } from '../i18n/index.js'
import { createRestClient } from '../services/mcp/api.js'
import { buildMcpServer } from '../services/mcp/tools.js'
import { getAllSettings } from '../services/settings.js'

// The MCP endpoint for AI assistants (issue #665): Streamable HTTP, stateless,
// plain JSON responses. Off until an admin turns on the `mcpEnabled` setting.
//
// Only ordinary API tokens get in. A session is a full login that must not end
// up in an assistant's configuration, and a token with admin access would hand
// the whole server to whatever text the assistant happens to read.
export default async function mcpRoutes(fastify: FastifyInstance) {
  // The per-member limit below runs after authentication, so a request with a
  // bad token never reaches it. This per-address one (same numbers as app.ts's
  // global limit, which the route's own limit replaces) comes first.
  const checkPerIpLimit = fastify.createRateLimit({ max: 300, timeWindow: '1 minute' })

  fastify.post(
    '/',
    {
      // Before the body is read or the token looked up.
      onRequest: async (request, reply) => {
        const limit = await checkPerIpLimit(request)
        if (!limit.isAllowed && limit.isExceeded) {
          reply.header('retry-after', limit.ttlInSeconds)
          throw Object.assign(new Error(`Rate limit exceeded, retry in ${limit.ttlInSeconds} seconds`), {
            statusCode: 429,
          })
        }
        if (!(await getAllSettings()).mcpEnabled) {
          return reply.status(403).send({ error: getT(request)('errors.mcpDisabled'), code: 'mcpDisabled' })
        }
      },
      preHandler: [fastify.authenticate],
      // A tool call is a few ids and a search text.
      bodyLimit: 64 * 1024,
      config: {
        // Every MCP call is a POST, reading included. What a tool does goes
        // through the REST routes with the same token, where a read-only
        // token (and READ_ONLY mode) is still refused any change.
        changesNothing: true,
        rateLimit: {
          max: 120,
          timeWindow: '1 minute',
          hook: 'preHandler',
          keyGenerator: (request) => `mcp:${request.user?.id ?? request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const t = getT(request)
      if (request.authMethod !== 'api-token') {
        return reply.status(403).send({ error: t('errors.mcpTokenRequired'), code: 'mcpTokenRequired' })
      }
      if (request.user!.isAdmin) {
        return reply.status(403).send({ error: t('errors.mcpAdminToken'), code: 'mcpAdminToken' })
      }
      // Batches left the MCP specification in 2025-06-18. One would count once
      // against the rate limit, and a request cancelled within its own batch
      // is never answered, which would keep this handler waiting forever.
      if (Array.isArray(request.body)) {
        return reply.status(400).send({
          jsonrpc: '2.0',
          id: null,
          error: { code: -32600, message: 'Batch requests are not supported' },
        })
      }

      const server = buildMcpServer({
        api: createRestClient(request),
        userId: request.user!.id,
        publicUrl: (await getAllSettings()).publicUrl,
        log: request.log,
      })
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        enableJsonResponse: true,
      })
      await server.connect(transport)
      try {
        // Only the headers matter to the transport; the body is already parsed.
        const headers = new Headers()
        for (const [name, value] of Object.entries(request.headers)) {
          if (typeof value === 'string') headers.set(name, value)
        }
        const response = await transport.handleRequest(
          new Request('http://famlin/api/mcp', { method: 'POST', headers }),
          {
            parsedBody: request.body,
          }
        )
        reply.status(response.status).header('cache-control', 'no-store')
        response.headers.forEach((value, name) => reply.header(name, value))
        return reply.send(await response.text())
      } finally {
        await server.close()
      }
    }
  )

  // Stateless: no server-sent stream to open and no session to end. 405 is
  // how the MCP specification tells a client that.
  fastify.route({
    method: ['GET', 'DELETE'],
    url: '/',
    handler: async (request, reply) =>
      reply
        .status(405)
        .header('allow', 'POST')
        .send({ error: getT(request)('errors.mcpPostOnly') }),
  })
}
