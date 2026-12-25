import fp from 'fastify-plugin'
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify'
import { getT } from '../i18n/index.js'
import { requestPathname } from '../utils/requestPath.js'

// HTTP methods that write or delete data. OPTIONS is deliberately excluded —
// @fastify/cors handles CORS preflight before this hook runs.
export const READ_ONLY_ERROR_CODE = 'READ_ONLY'

const MUTATING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

// Endpoints that must stay writable in read-only mode so visitors can still
// sign in and browse. All other POST/PUT/PATCH/DELETE requests are rejected.
const ALLOWED_MUTATING_PREFIXES = [
  '/api/auth/login',
  '/api/auth/oidc',
  // Sign in with Apple is a login endpoint like the two above, not a
  // mutation a visitor can abuse. It has to stay reachable here because the
  // demo instance is what App Review signs into, and guideline 4.8 requires
  // the Apple option to actually work wherever the SSO one does.
  '/api/auth/apple',
  '/api/auth/setup',
]

function isAllowedMutatingRequest(url: string): boolean {
  return ALLOWED_MUTATING_PREFIXES.some((prefix) => url === prefix || url.startsWith(`${prefix}/`))
}

/**
 * When READ_ONLY=true, rejects every mutating request with 403, except for a
 * short allow-list of authentication/session endpoints. This lets a demo
 * instance serve public read access without risk of abuse via posts,
 * comments, uploads, admin changes, etc.
 */
export default fp(async function readOnlyPlugin(fastify: FastifyInstance) {
  if (process.env.READ_ONLY !== 'true') return

  fastify.addHook('onRequest', async (request: FastifyRequest, reply: FastifyReply) => {
    if (!MUTATING_METHODS.has(request.method)) return
    // The MCP endpoint, where reading is a POST too. Its tools call the REST
    // routes, which this plugin still guards.
    if (request.routeOptions.config.changesNothing) return

    // Normalized, not `request.raw.url`: the allow-list is prefix-based, so on
    // the raw string `POST /api/auth/login/../../posts` matches the
    // `/api/auth/login` prefix and is waved through, then routes to
    // /api/posts — writing to a supposedly read-only instance. Normalizing
    // also strips the query string, which the raw form left attached
    // (`/api/auth/login?next=/` failed to match its own allow-list entry).
    const url = requestPathname(request.raw.url)
    if (isAllowedMutatingRequest(url)) return

    const t = getT(request)
    // `code` lets clients recognize a demo block and explain it, instead of
    // treating it as a generic failure (web shows a notice for it).
    return reply.status(403).send({ error: t('errors.readOnly'), code: READ_ONLY_ERROR_CODE })
  })

  fastify.log.info('Read-only mode enabled: mutating requests are blocked')
})
