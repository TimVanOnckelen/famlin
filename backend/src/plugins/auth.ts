import fp from 'fastify-plugin'
import type { FastifyInstance, FastifyPluginAsync, FastifyRequest, FastifyReply } from 'fastify'
import { createRemoteJWKSet, jwtVerify, SignJWT, type JWTPayload } from 'jose'
import { config } from '../config.js'
import { prisma } from '../db.js'
import { getOidcSettings, isEmailAllowed } from '../services/settings.js'
import { API_TOKEN_PREFIX, verifyApiToken } from '../services/apiTokens.js'
import { isGroupMember } from '../services/groups.js'
import type { IntegrationLabel } from '../services/integrationLabel.js'
import { getT } from '../i18n/index.js'

// Methods a read-only API token may use. Everything else is refused, so a new
// mutating route is covered without having to opt in.
const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
export const READ_ONLY_TOKEN_ERROR_CODE = 'readOnlyToken'

export interface AuthenticatedRequest extends FastifyRequest {
  user: {
    id: string
    email: string
    name: string
    isAdmin: boolean
  }
}

declare module 'fastify' {
  interface FastifyRequest {
    user?: AuthenticatedRequest['user']
    // How this request authenticated: an interactive login session (JWT) or a
    // developer personal access token. Routes that mint new credentials
    // (routes/api-tokens.ts) require 'session' so a leaked PAT can't be used
    // to create replacement PATs and outlive its own revocation.
    authMethod?: 'session' | 'api-token'
    // Set for API token requests only: the label for posts and comments the
    // request creates (services/integrationLabel.ts).
    via?: IntegrationLabel
    // Set for API token requests only: whether the token is read-only. The
    // refusal itself is in `authenticate`; this is for a route that offers
    // less to such a token (routes/mcp.ts).
    readOnlyToken?: boolean
  }
  interface FastifyContextConfig {
    // Lets a read-only API token, and READ_ONLY mode (plugins/readOnly.ts), use
    // this route although its method isn't a read. Only for a route that
    // itself changes nothing (routes/mcp.ts): whatever it causes goes through
    // other routes, where the token and the mode are checked again.
    changesNothing?: boolean
  }
  interface FastifyInstance {
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

interface DiscoveryDocument {
  issuer: string
  jwks_uri: string
  authorization_endpoint: string
  token_endpoint: string
}

// Discovery documents and their JWKS keysets rarely change, so cache them
// per issuer instead of re-fetching on every login.
const discoveryCache = new Map<string, { doc: DiscoveryDocument; jwks: ReturnType<typeof createRemoteJWKSet> }>()

export async function getDiscovery(issuer: string) {
  const cached = discoveryCache.get(issuer)
  if (cached) return cached

  const res = await fetch(`${issuer}/.well-known/openid-configuration`)
  if (!res.ok) {
    throw new Error('Could not reach the OIDC provider')
  }
  const doc = (await res.json()) as DiscoveryDocument
  const jwks = createRemoteJWKSet(new URL(doc.jwks_uri))

  const entry = { doc, jwks }
  discoveryCache.set(issuer, entry)
  return entry
}

// Thrown for expected, user-facing OIDC failures so routes can map them to a
// translated message instead of leaking jose/fetch internals via err.message.
export class OidcError extends Error {
  constructor(public code: 'not_configured' | 'no_email' | 'email_not_verified' | 'not_allowed' | 'exchange_failed') {
    super(code)
    this.name = 'OidcError'
  }
}

// Server-mediated authorization code exchange for providers (e.g. Google)
// that reject a secretless PKCE exchange from a public client — see
// oidcClientSecret in services/settings.ts. Unlike the client-side PKCE flow,
// the secret itself is proof of client identity, so codeVerifier is optional
// here (still passed through when the caller generated one, for defense in
// depth, but its absence isn't a problem).
export async function exchangeOidcCode(params: {
  code: string
  redirectUri: string
  codeVerifier?: string
}): Promise<string> {
  const { issuer, clientId, clientSecret } = await getOidcSettings()
  if (!issuer || !clientId || !clientSecret) {
    throw new OidcError('not_configured')
  }

  const { doc } = await getDiscovery(issuer)

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code: params.code,
    redirect_uri: params.redirectUri,
    client_id: clientId,
    client_secret: clientSecret,
  })
  if (params.codeVerifier) {
    body.set('code_verifier', params.codeVerifier)
  }

  const res = await fetch(doc.token_endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  })

  const data = (await res.json().catch(() => null)) as { id_token?: string } | null
  if (!res.ok || !data?.id_token) {
    throw new OidcError('exchange_failed')
  }
  return data.id_token
}

export async function verifyOidcToken(idToken: string, options?: { allowUnlisted?: boolean }) {
  const { issuer, clientId } = await getOidcSettings()

  if (!issuer || !clientId) {
    throw new OidcError('not_configured')
  }

  const { doc, jwks } = await getDiscovery(issuer)

  const { payload } = await jwtVerify(idToken, jwks, {
    issuer: doc.issuer,
    audience: clientId,
  })

  const email = (payload.email as string | undefined)?.toLowerCase()
  if (!email) {
    throw new OidcError('no_email')
  }

  // Accounts are matched on email alone, so an unverified email claim would
  // let anyone who can register that address at the provider (self-signup
  // with verification off, a user-editable email field) sign straight into
  // the existing Famlin account for it. Only an explicit `false` is refused:
  // some providers (e.g. Microsoft Entra) never emit the claim at all, and
  // for those the admin is trusting the provider's email by configuring it.
  if (payload.email_verified === false || payload.email_verified === 'false') {
    throw new OidcError('email_not_verified')
  }

  // A valid invite is its own authorization, so it can provision an account
  // for an email that isn't on the allowedEmails whitelist.
  if (!options?.allowUnlisted && !(await isEmailAllowed(email))) {
    throw new OidcError('not_allowed')
  }

  return {
    email,
    name: (payload.name as string | undefined) || email.split('@')[0],
    picture: payload.picture as string | undefined,
  }
}

// Session and media tokens are HS256 JWTs signed with JWT_SECRET (the same
// format jsonwebtoken produced, so tokens issued before the switch to jose
// stay valid).
const sessionKey = new TextEncoder().encode(config.JWT_SECRET)

function signSessionJwt(claims: JWTPayload, expiresIn: string): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(sessionKey)
}

async function verifySessionJwt(token: string): Promise<JWTPayload> {
  const { payload } = await jwtVerify(token, sessionKey, { algorithms: ['HS256'] })
  return payload
}

export function createUserToken(user: {
  id: string
  email: string
  name: string
  isAdmin: boolean
  tokenVersion: number
}): Promise<string> {
  return signSessionJwt(
    { id: user.id, email: user.email, name: user.name, isAdmin: user.isAdmin, tokenVersion: user.tokenVersion },
    '30d'
  )
}

// Session tokens carry no `scope` claim. Media tokens are signed with the same
// secret, so without this check a 7-day media token lifted from any image URL
// (copied link, proxy/access log) would pass as a full session credential.
export async function verifyToken(token: string) {
  const decoded = (await verifySessionJwt(token)) as unknown as AuthenticatedRequest['user'] & {
    tokenVersion: number
    scope?: unknown
  }
  if (decoded.scope !== undefined) {
    throw new Error('not a session token')
  }
  return decoded
}

// A narrow-scope, longer-lived token used only to authorize reading files
// under /uploads — issued separately from the main session token so it can
// be embedded in image/video URLs (query string) without exposing the full
// session credential to proxy/CDN logs. Carries the user's tokenVersion so a
// password reset / account deletion can invalidate it the same way it
// invalidates a session token (see isSessionCurrent).
// `session: true` marks a token a signed-in session asked for (not an API
// token); only those open a member's personal Immich library.
export function createMediaToken(
  userId: string,
  tokenVersion: number,
  opts: { session?: boolean } = {}
): Promise<string> {
  const claims = { id: userId, scope: 'media', tokenVersion, ...(opts.session ? { session: true } : {}) }
  return signSessionJwt(claims, '7d')
}

export async function verifyMediaToken(
  token: string
): Promise<{ id: string; tokenVersion?: number; session: boolean } | null> {
  try {
    const decoded = (await verifySessionJwt(token)) as {
      id?: string
      scope?: string
      tokenVersion?: number
      session?: unknown
    }
    if (decoded.scope !== 'media' || !decoded.id) return null
    return { id: decoded.id, tokenVersion: decoded.tokenVersion, session: decoded.session === true }
  } catch {
    return null
  }
}

// /uploads is hit once per photo/video rendered (dozens per feed screen), far
// more often than any other authenticated route, so isSessionCurrent's DB
// lookup is cached briefly per user. Explicitly invalidated by every route
// that changes tokenVersion (see invalidateSessionCache calls in
// routes/auth.ts and routes/admin.ts) so revocation still takes effect
// immediately in the normal case; the TTL only bounds staleness if a call
// site is ever missed.
const SESSION_CACHE_TTL_MS = 5_000
const sessionCache = new Map<string, { tokenVersion: number; expiresAt: number }>()

export function invalidateSessionCache(userId: string) {
  sessionCache.delete(userId)
}

// After a restore on a running server every user's tokenVersion changed at once.
export function clearSessionCache() {
  sessionCache.clear()
}

// Confirms a decoded token still corresponds to an existing user at its
// issued tokenVersion — the DB check that `verifyToken`/`verifyMediaToken`
// (signature + expiry only) can't do on their own. Used by the /uploads auth
// hook so a deleted user or a token from before a password reset loses media
// access immediately, matching the guarantee the main `authenticate`
// decorator makes.
export async function isSessionCurrent(decoded: { id: string; tokenVersion?: number }): Promise<boolean> {
  const cached = sessionCache.get(decoded.id)
  const now = Date.now()
  let user: { tokenVersion: number }

  if (cached && cached.expiresAt > now) {
    user = cached
  } else {
    const found = await prisma.user.findUnique({
      where: { id: decoded.id },
      select: { tokenVersion: true },
    })
    if (!found) {
      sessionCache.delete(decoded.id)
      return false
    }
    user = found
    sessionCache.set(decoded.id, { ...found, expiresAt: now + SESSION_CACHE_TTL_MS })
  }

  if (decoded.tokenVersion !== undefined && user.tokenVersion !== decoded.tokenVersion) return false
  return true
}

// Shared by anything gated the same way /uploads/* is: accepts either a
// normal session token (header) or a scoped media token (query string, for
// <Image>/<Video> sources that can't send custom headers) — see
// routes/uploads.ts and routes/immich.ts. Returns the authenticated user id,
// or null if neither form of auth checks out.
export async function authenticateMediaRequest(request: FastifyRequest): Promise<string | null> {
  const authHeader = request.headers.authorization
  if (authHeader?.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7)
    if (bearer.startsWith(API_TOKEN_PREFIX)) {
      // Developer personal access tokens can read media too — verifyApiToken
      // already checks existence (revocation) and expiry against the DB.
      const verified = await verifyApiToken(bearer)
      if (verified) return verified.user.id
    } else {
      try {
        const decoded = await verifyToken(bearer)
        if (await isSessionCurrent(decoded)) return decoded.id
      } catch {
        // fall through to the media-token check below
      }
    }
  }

  const queryToken = (request.query as { token?: string } | undefined)?.token
  if (queryToken) {
    const decoded = await verifyMediaToken(queryToken)
    if (decoded && (await isSessionCurrent(decoded))) return decoded.id
  }

  return null
}

// authenticateMediaRequest without API tokens: a session bearer token, or a
// media token issued to a session.
export async function authenticateSessionMediaRequest(request: FastifyRequest): Promise<string | null> {
  const authHeader = request.headers.authorization
  if (authHeader?.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7)
    if (bearer.startsWith(API_TOKEN_PREFIX)) return null
    try {
      const decoded = await verifyToken(bearer)
      if (await isSessionCurrent(decoded)) return decoded.id
    } catch {
      // fall through to the media-token check below
    }
  }

  const queryToken = (request.query as { token?: string } | undefined)?.token
  if (queryToken) {
    const decoded = await verifyMediaToken(queryToken)
    if (decoded?.session && (await isSessionCurrent(decoded))) return decoded.id
  }

  return null
}

// Returns true (and sends a 403) when the caller is not an admin. Callers MUST
// `return` when this returns true, otherwise the handler keeps executing after
// the 403 is sent and the mutation still runs.
export function requireAdmin(request: FastifyRequest, reply: FastifyReply): boolean {
  if (!request.user?.isAdmin) {
    reply.status(403).send({ error: getT(request)('errors.adminRequired') })
    return true
  }
  return false
}

// requireAdmin, and only from a signed-in session — never an API token, even
// one with admin access (key material, destructive restores). Same contract.
export function requireAdminSession(request: FastifyRequest, reply: FastifyReply): boolean {
  if (requireAdmin(request, reply)) return true
  if (request.authMethod !== 'session') {
    reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
    return true
  }
  return false
}

// Returns true (and sends a 403) unless the caller is a server admin or a
// family admin of groupId (GroupMember.role 'ADMIN'). Session-only, like
// requireAdminSession: a leaked API token must not manage a family. Same
// contract as requireAdmin: callers MUST `return` when this returns true.
export async function requireFamilyAdmin(
  request: FastifyRequest,
  reply: FastifyReply,
  groupId: string
): Promise<boolean> {
  if (request.authMethod !== 'session') {
    reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
    return true
  }
  if (request.user?.isAdmin) return false
  const membership = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId: request.user!.id } },
    select: { role: true },
  })
  if (membership?.role !== 'ADMIN') {
    reply.status(403).send({ error: getT(request)('errors.familyAdminRequired') })
    return true
  }
  return false
}

// Returns true (and sends a 403) when the caller isn't a member of groupId.
// Same contract as requireAdmin: callers MUST `return` when this returns true.
export async function requireGroupMember(
  request: FastifyRequest,
  reply: FastifyReply,
  groupId: string
): Promise<boolean> {
  if (!(await isGroupMember(groupId, request.user!.id))) {
    reply.status(403).send({ error: getT(request)('errors.notGroupMember') })
    return true
  }
  return false
}

const authPlugin: FastifyPluginAsync = async (fastify: FastifyInstance) => {
  fastify.decorate('authenticate', async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const authHeader = request.headers.authorization
      if (!authHeader?.startsWith('Bearer ')) {
        return reply.status(401).send({ error: getT(request)('errors.missingOrInvalidAuthHeader') })
      }

      const token = authHeader.slice(7)

      // Developer personal access token — the DB row is the credential
      // (existence = valid, deletion = revoked), so unlike a JWT there is no
      // signature or tokenVersion to check.
      if (token.startsWith(API_TOKEN_PREFIX)) {
        const verified = await verifyApiToken(token)
        if (!verified) {
          return reply.status(401).send({ error: getT(request)('errors.unauthorized') })
        }
        if (verified.readOnly && !READ_METHODS.has(request.method) && !request.routeOptions.config.changesNothing) {
          return reply
            .status(403)
            .send({ error: getT(request)('errors.readOnlyToken'), code: READ_ONLY_TOKEN_ERROR_CODE })
        }
        request.user = verified.user
        request.authMethod = 'api-token'
        request.via = verified.via
        request.readOnlyToken = verified.readOnly
        return
      }

      const decoded = await verifyToken(token)

      const user = await prisma.user.findUnique({
        where: { id: decoded.id },
        select: { id: true, email: true, name: true, isAdmin: true, tokenVersion: true },
      })

      if (!user) {
        return reply.status(401).send({ error: getT(request)('errors.userNotFound') })
      }

      // Lets a password change/reset or an admin-forced sign-out invalidate
      // every token issued before it, without needing a token blocklist.
      if (user.tokenVersion !== decoded.tokenVersion) {
        return reply.status(401).send({ error: getT(request)('errors.sessionExpired') })
      }

      const { tokenVersion: _tokenVersion, ...publicUser } = user
      request.user = publicUser
      request.authMethod = 'session'
    } catch {
      return reply.status(401).send({ error: getT(request)('errors.unauthorized') })
    }
  })
}

export default fp(authPlugin)
