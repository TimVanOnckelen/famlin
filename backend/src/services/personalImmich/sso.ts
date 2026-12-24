import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import { prisma } from '../../db.js'
import { MediaProviderError } from '../media/types.js'
import { connectPersonalImmich, PERSONAL_IMMICH_PERMISSIONS } from './connection.js'
import { getPersonalImmichServer } from './credentials.js'
import { openText, sealText } from './crypto.js'
import { PersonalImmichError } from './errors.js'
import { IMMICH_UUID_RE, personalImmichRequest } from './library.js'

// "Connect with SSO" (issue #660): the member signs in through Immich's own
// SSO login, and the session that yields is used once to make a read-only API
// key. There is no server state: everything the second half needs travels in
// the encrypted `state`, so any replica can finish.

export const SSO_CALLBACK_PATH = '/api/personal-immich/sso/callback'

const STATE_PURPOSE = 'famlin/personal-immich-sso-state/v1'
const STATE_CONTEXT = 'sso-state'
const RESULT_PURPOSE = 'famlin/personal-immich-sso-result/v1'
const RESULT_CONTEXT = 'sso-result'
const STATE_TTL_MS = 10 * 60_000
// The only parameters of the provider's redirect that are passed on.
const CALLBACK_PARAMS = ['code', 'state', 'iss', 'session_state']

export type SsoPlatform = 'web' | 'mobile'

const stateSchema = z.object({
  userId: z.string(),
  codeVerifier: z.string(),
  platform: z.enum(['web', 'mobile']),
  redirectUri: z.string(),
  serverUrl: z.string(),
  exp: z.number(),
})

export function openSsoState(state: string): z.infer<typeof stateSchema> | null {
  const text = openText(STATE_PURPOSE, STATE_CONTEXT, state)
  return text ? stateSchema.parse(JSON.parse(text)) : null
}

// What the callback hands to the client instead of the login code itself.
// Immich only uses PKCE when the provider supports it, and another Android app
// can claim our URL scheme: sealed together with the state, an intercepted
// result is of no use to anyone but the member who started.
export function sealSsoResult(query: Record<string, unknown>): string {
  const params = new URLSearchParams()
  for (const name of CALLBACK_PARAMS) {
    const value = query[name]
    if (typeof value === 'string') params.set(name, value)
  }
  return sealText(RESULT_PURPOSE, RESULT_CONTEXT, params.toString())
}

const failed = () => new PersonalImmichError(400, 'immichSsoFailed')

interface CallOptions {
  method?: string
  body?: object
  accessToken?: string
  timeoutMs?: number
}

// One Immich call without an API key. Never logs: request and response bodies
// here hold codes, session tokens and key secrets.
async function call(serverUrl: string, path: string, options: CallOptions = {}): Promise<unknown> {
  const { method = 'GET', body, accessToken, timeoutMs } = options
  let res: Response
  try {
    res = await personalImmichRequest(
      path,
      { serverUrl, apiKey: '' },
      {
        method,
        timeoutMs,
        headers: {
          ...(body ? { 'Content-Type': 'application/json' } : {}),
          ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }
    )
  } catch (err) {
    if (err instanceof MediaProviderError && err.code === 'unauthorized') throw failed()
    throw new PersonalImmichError(502, 'immichUnreachable')
  }
  if (!res.ok) {
    await res.body?.cancel()
    throw failed()
  }
  if (res.status === 204) return null
  return res.json().catch(() => null)
}

// Null when Immich doesn't answer.
export async function immichHasOauth(serverUrl: string, timeoutMs?: number): Promise<boolean | null> {
  try {
    const features = (await call(serverUrl, '/server/features', { timeoutMs })) as { oauth?: unknown } | null
    return typeof features?.oauth === 'boolean' ? features.oauth : null
  } catch {
    return null
  }
}

export async function startPersonalImmichSso(
  userId: string,
  platform: SsoPlatform,
  origin: string
): Promise<{ url: string }> {
  const { serverUrl } = await getPersonalImmichServer()
  const oauth = await immichHasOauth(serverUrl)
  if (oauth === null) throw new PersonalImmichError(502, 'immichUnreachable')
  if (!oauth) throw new PersonalImmichError(400, 'immichSsoUnavailable')

  const codeVerifier = randomBytes(32).toString('base64url')
  const redirectUri = `${origin}${SSO_CALLBACK_PATH}`
  const state = sealText(
    STATE_PURPOSE,
    STATE_CONTEXT,
    JSON.stringify({ userId, codeVerifier, platform, redirectUri, serverUrl, exp: Date.now() + STATE_TTL_MS })
  )
  const data = (await call(serverUrl, '/oauth/authorize', {
    method: 'POST',
    body: { redirectUri, state, codeChallenge: createHash('sha256').update(codeVerifier).digest('base64url') },
  })) as { url?: unknown } | null
  // The client navigates to this, so nothing but a web page.
  const url = typeof data?.url === 'string' && URL.canParse(data.url) ? new URL(data.url) : null
  if (!url || (url.protocol !== 'https:' && url.protocol !== 'http:')) throw failed()
  return { url: url.href }
}

export async function finishPersonalImmichSso(userId: string, query: string): Promise<void> {
  const sealed = new URLSearchParams(query.replace(/^[?#]/, '')).get('result') ?? ''
  const params = new URLSearchParams(openText(RESULT_PURPOSE, RESULT_CONTEXT, sealed) ?? '')
  const rawState = params.get('state') ?? ''
  const state = openSsoState(rawState)
  // Only the member who started may finish: otherwise a link sent to someone
  // else would attach their Immich account to the sender.
  if (!state || state.userId !== userId) throw failed()
  const { serverUrl } = await getPersonalImmichServer()
  if (state.exp < Date.now() || state.serverUrl !== serverUrl) {
    throw new PersonalImmichError(400, 'immichSsoExpired')
  }
  if (!params.get('code')) throw failed()

  const session = (await call(serverUrl, '/oauth/callback', {
    method: 'POST',
    body: { url: `${state.redirectUri}?${params}`, state: rawState, codeVerifier: state.codeVerifier },
  })) as { accessToken?: unknown; userId?: unknown } | null
  if (typeof session?.accessToken !== 'string' || !session.accessToken) throw failed()
  const { accessToken } = session

  try {
    if (typeof session.userId !== 'string') throw failed()
    await requireSameAccount(userId, serverUrl, session.userId)
    await createAndStoreKey(userId, serverUrl, accessToken)
  } finally {
    // It can do anything in their account, so it ends here whatever happened.
    await call(serverUrl, '/auth/logout', { method: 'POST', accessToken }).catch(() => {
      console.warn('Could not log out the Immich session used to connect')
    })
  }
}

// Checked before a key exists. connectPersonalImmich checks again.
async function requireSameAccount(userId: string, serverUrl: string, immichUserId: string) {
  const existing = await prisma.userImmichConnection.findUnique({ where: { userId } })
  if (existing?.disconnectStatus === 'running') throw new PersonalImmichError(409, 'immichDisconnecting')
  if (existing && existing.serverUrl === serverUrl && existing.immichUserId !== immichUserId) {
    throw new PersonalImmichError(409, 'immichAccountMismatch')
  }
}

async function createAndStoreKey(userId: string, serverUrl: string, accessToken: string) {
  const created = (await call(serverUrl, '/api-keys', {
    method: 'POST',
    accessToken,
    body: { name: 'Famlin', permissions: PERSONAL_IMMICH_PERMISSIONS },
  })) as { secret?: unknown; apiKey?: { id?: unknown } } | null
  const id = created?.apiKey?.id
  try {
    if (typeof created?.secret !== 'string') throw failed()
    // The key must not follow a server address that changed meanwhile.
    if ((await getPersonalImmichServer()).serverUrl !== serverUrl) {
      throw new PersonalImmichError(400, 'immichSsoExpired')
    }
    await connectPersonalImmich(userId, created.secret)
  } catch (err) {
    if (typeof id === 'string' && IMMICH_UUID_RE.test(id)) {
      await call(serverUrl, `/api-keys/${id}`, { method: 'DELETE', accessToken }).catch(() => {
        console.warn('Could not delete the unused Immich API key')
      })
    }
    throw err
  }
}
