import { sealSsoResult } from '../src/services/personalImmich/sso.js'
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { updateSettings, __resetSettingsCacheForTests } from '../src/services/settings.js'
import { __clearImmichServerVersionCacheForTests } from '../src/services/media/immich.js'
import { __resetIntegrationChecksForTests, getIntegrationsOverview } from '../src/services/integrations.js'
import { decryptPersonalKey, sealText } from '../src/services/personalImmich/crypto.js'
import { redactLoggedUrl } from '../src/utils/logRedaction.js'
import { buildTestApp, createUser, authHeader } from './helpers.js'
import { FakeImmich, FAKE_IMMICH_URL, PERSONAL_PERMISSIONS } from './personalImmichFake.js'

const BASE = '/api/personal-immich'
const HOST = 'famlin.test'

type TestUser = Awaited<ReturnType<typeof createUser>>

describe('My Immich: connect with SSO', () => {
  let app: FastifyInstance
  let immich: FakeImmich

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await prisma.userImmichConnection.deleteMany()
    immich = new FakeImmich()
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => immich.handle(String(input), init))
    __resetSettingsCacheForTests()
    __clearImmichServerVersionCacheForTests()
    __resetIntegrationChecksForTests()
    await updateSettings({
      immichServerUrl: FAKE_IMMICH_URL,
      immichPersonalEnabled: true,
      immichPersonalSsoEnabled: true,
      publicUrl: '',
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const post = (user: TestUser, url: string, payload: object, headers: Record<string, string> = {}) =>
    app.inject({
      method: 'POST',
      url: `${BASE}${url}`,
      headers: { host: HOST, ...authHeader(user), ...headers },
      payload,
    })

  async function start(user: TestUser, platform: 'web' | 'mobile' = 'web') {
    const res = await post(user, '/connection/sso/start', { platform })
    expect(res.statusCode).toBe(200)
    return res.json().url as string
  }

  const finishWith = (user: TestUser, query: string) => post(user, '/connection/sso/finish', { query })
  // What the client gets back for the provider's redirect, without the callback.
  const finish = (user: TestUser, query: string) =>
    finishWith(user, `result=${sealSsoResult(Object.fromEntries(new URLSearchParams(query)))}`)

  const callback = (query: string) =>
    app.inject({ method: 'GET', url: `${BASE}/sso/callback?${query}`, headers: { host: HOST } })

  async function member(name = 'Mia') {
    const user = await createUser({ name })
    const account = immich.addUser(name)
    // Only keys made through SSO count below.
    immich.revokeKey(account.apiKey)
    return { user, immichUserId: account.userId }
  }

  const rows = () => prisma.userImmichConnection.findMany()
  const paths = () => immich.log.map((entry) => `${entry.method} ${entry.path}`)

  it('connects with a read-only key and ends the Immich session, leaking nothing', async () => {
    const { user, immichUserId } = await member()
    const output: string[] = []
    for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
      vi.spyOn(console, method).mockImplementation((...args) => void output.push(args.join(' ')))
    }

    const url = await start(user)
    const query = immich.approveSso(url, immichUserId)
    const redirected = await callback(query)
    const token = () => [...immich.sessions.keys()][0]
    let accessToken = ''
    const handle = immich.handle.bind(immich)
    vi.spyOn(immich, 'handle').mockImplementation(async (u, init) => {
      const res = await handle(u, init)
      accessToken ||= token() ?? ''
      return res
    })
    const res = await finishWith(user, redirected.headers.location!.split('#immich-sso?')[1])

    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'connected', ssoAvailable: true, account: { name: 'Mia' } })
    expect([...immich.keys.values()]).toEqual([
      expect.objectContaining({ name: 'Famlin', userId: immichUserId, permissions: PERSONAL_PERMISSIONS }),
    ])
    expect(immich.sessions.size).toBe(0)
    expect(paths()).toContain('POST /auth/logout')

    const [secret] = [...immich.keys.keys()]
    const [row] = await rows()
    expect(decryptPersonalKey(row.encryptedApiKey!, user.id)).toBe(secret)
    expect(accessToken).not.toBe('')
    const code = new URLSearchParams(query).get('code')!
    for (const text of [res.body, output.join('\n')]) {
      expect(text).not.toContain(secret)
      expect(text).not.toContain(accessToken)
      expect(text).not.toContain(code)
    }
  })

  it('redacts the code and state from logged URLs', () => {
    expect(redactLoggedUrl(`${BASE}/sso/callback?code=abc&st%61te=v1.x&session_state=s&iss=i`)).toBe(
      `${BASE}/sso/callback?code=[redacted]&st%61te=[redacted]&session_state=[redacted]&iss=i`
    )
  })

  it('refuses to finish for another member, before anything is made in Immich', async () => {
    const attacker = await member('Eve')
    const victim = await member('Vic')
    const query = immich.approveSso(await start(attacker.user), victim.immichUserId)

    const res = await finish(victim.user, query)

    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('immichSsoFailed')
    expect(paths()).not.toContain('POST /oauth/callback')
    expect(paths()).not.toContain('POST /api-keys')
    expect(await rows()).toEqual([])
  })

  it('refuses an expired, tampered, foreign or reused state', async () => {
    const { user, immichUserId } = await member()
    const query = immich.approveSso(await start(user), immichUserId)

    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 11 * 60_000 })
    const expired = await finish(user, query)
    vi.useRealTimers()
    expect(expired.json().code).toBe('immichSsoExpired')

    const params = new URLSearchParams(query)
    const state = params.get('state')!
    params.set('state', `${state.slice(0, -4)}${state.endsWith('AAAA') ? 'BBBB' : 'AAAA'}`)
    expect((await finish(user, params.toString())).json().code).toBe('immichSsoFailed')

    // Sealed for another purpose with the same secret.
    params.set('state', sealText('famlin/personal-immich-key/v1', 'sso-state', JSON.stringify({ userId: user.id })))
    expect((await finish(user, params.toString())).json().code).toBe('immichSsoFailed')
    expect(paths()).not.toContain('POST /oauth/callback')

    expect((await finish(user, query)).statusCode).toBe(200)
    const again = await finish(user, query)
    expect(again.json().code).toBe('immichSsoFailed')
    expect(immich.keys.size).toBe(1)
  })

  it('refuses when the server address changed between start and finish', async () => {
    const { user, immichUserId } = await member()
    const query = immich.approveSso(await start(user), immichUserId)
    await updateSettings({ immichServerUrl: 'http://other.test' })

    const res = await finish(user, query)

    expect(res.json().code).toBe('immichSsoExpired')
    expect(immich.log.some((entry) => entry.url.startsWith('http://other.test'))).toBe(false)
    expect(await rows()).toEqual([])
  })

  it('answers 409 for another Immich account without making a key', async () => {
    const { user, immichUserId } = await member()
    await finish(user, immich.approveSso(await start(user), immichUserId))
    const other = immich.addUser('Other')
    immich.revokeKey(other.apiKey)
    immich.log = []

    const res = await finish(user, immich.approveSso(await start(user), other.userId))

    expect(res.statusCode).toBe(409)
    expect(res.json().code).toBe('immichAccountMismatch')
    expect(paths()).not.toContain('POST /api-keys')
    expect(paths()).toContain('POST /auth/logout')
    expect(immich.sessions.size).toBe(0)
    expect((await rows())[0].immichUserId).toBe(immichUserId)
  })

  it('deletes the new key and logs out when storing it fails', async () => {
    const { user, immichUserId } = await member()
    const query = immich.approveSso(await start(user), immichUserId)
    // Checking the new key fails, so it can't be stored.
    const handle = immich.handle.bind(immich)
    vi.spyOn(immich, 'handle').mockImplementation(async (url, init) =>
      url.endsWith('/api/users/me') ? new Response('', { status: 500 }) : handle(url, init)
    )

    const res = await finish(user, query)

    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('immichUnreachable')
    expect(paths().some((p) => p.startsWith('DELETE /api-keys/'))).toBe(true)
    expect(immich.keys.size).toBe(0)
    expect(immich.sessions.size).toBe(0)
    expect(await rows()).toEqual([])
  })

  it('is for signed-in members only, never an API token', async () => {
    const { user } = await member()
    const created = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(user),
      payload: { name: 'script' },
    })
    const pat = { authorization: `Bearer ${created.json().token}` }

    for (const [url, payload] of [
      ['/connection/sso/start', { platform: 'web' }],
      ['/connection/sso/finish', { query: 'code=a&state=b' }],
    ] as const) {
      expect((await post(user, url, payload, pat)).statusCode).toBe(403)
    }
    expect(immich.log).toEqual([])
  })

  it('is off by default and needs both switches', async () => {
    const { user } = await member()
    const connection = () =>
      app.inject({ method: 'GET', url: `${BASE}/connection`, headers: authHeader(user) }).then((r) => r.json())
    const refused = async () => {
      expect((await connection()).ssoAvailable).toBe(false)
      const res = await post(user, '/connection/sso/start', { platform: 'web' })
      expect(res.statusCode).toBe(403)
      expect(res.json().code).toBe('personalImmichDisabled')
      expect((await finish(user, 'code=a&state=b')).statusCode).toBe(403)
    }

    await prisma.setting.deleteMany({ where: { key: 'immichPersonalSsoEnabled' } })
    __resetSettingsCacheForTests()
    await refused()
    await updateSettings({ immichPersonalSsoEnabled: true, immichPersonalEnabled: false })
    await refused()
  })

  it('says so when Immich has no SSO, and tells the admin', async () => {
    const { user } = await member()
    immich.oauth = false

    const res = await post(user, '/connection/sso/start', { platform: 'web' })

    expect(res.json().code).toBe('immichSsoUnavailable')
    const overview = await getIntegrationsOverview()
    expect(overview.integrations.find((i) => i.id === 'immich')!.personal).toMatchObject({ oauth: false })
  })

  it('refuses an authorize URL that is not a web page', async () => {
    const { user } = await member()
    immich.authorizeUrl = 'javascript:alert(1)'

    const res = await post(user, '/connection/sso/start', { platform: 'web' })

    expect(res.json().code).toBe('immichSsoFailed')
  })

  it('sends the callback to the client it started on, and nowhere else', async () => {
    const { user, immichUserId } = await member()

    const web = await callback(`${immich.approveSso(await start(user), immichUserId)}&redirect=https://evil.test`)
    expect(web.statusCode).toBe(302)
    expect(web.headers.location).toMatch(/^\/profile#immich-sso\?result=[^&]+$/)
    expect(web.headers.location).not.toContain('evil')
    expect(web.headers['cache-control']).toBe('no-store')
    expect(web.headers['referrer-policy']).toBe('no-referrer')

    const mobile = await callback(immich.approveSso(await start(user, 'mobile'), immichUserId))
    expect(mobile.headers.location).toMatch(/^famlin:\/\/immich-sso\?result=[^&]+$/)

    // Nothing was finished by the callback itself.
    expect(paths()).not.toContain('POST /oauth/callback')
  })

  it('never hands the login code to the client, nor accepts a bare one', async () => {
    const { user, immichUserId } = await member()
    const query = immich.approveSso(await start(user, 'mobile'), immichUserId)
    const location = (await callback(query)).headers.location!
    expect(location).not.toContain(new URLSearchParams(query).get('code')!)

    expect((await finishWith(user, query)).json().code).toBe('immichSsoFailed')
    expect(paths()).not.toContain('POST /oauth/callback')
    expect((await finishWith(user, location.split('?')[1])).statusCode).toBe(200)
  })

  it('shows an error page for a callback without a valid state', async () => {
    for (const query of ['code=a', 'code=a&state=https://evil.test', 'state=v1.zzz']) {
      const res = await callback(query)
      expect(res.statusCode).toBe(400)
      expect(res.headers['content-type']).toContain('text/html')
      expect(res.headers.location).toBeUndefined()
      expect(res.body).not.toContain('evil')
    }
  })

  it('passes a cancel at the provider through', async () => {
    const { user } = await member()
    const state = new URL(await start(user)).searchParams.get('state')!

    const res = await callback(new URLSearchParams({ error: 'access_denied', state }).toString())

    expect(res.headers.location).toContain('error=access_denied')
    const finished = await finishWith(user, res.headers.location!.split('#immich-sso?')[1])
    expect(finished.json().code).toBe('immichSsoFailed')
    expect(paths()).not.toContain('POST /oauth/callback')
  })

  it('builds the redirect URI from the public URL, else the request, ignoring forwarded headers', async () => {
    const { user } = await member()
    const redirectUri = () => [...immich.authorizations.values()].at(-1)!.redirectUri

    await post(user, '/connection/sso/start', { platform: 'web' }, { 'x-forwarded-host': 'evil.test' })
    expect(redirectUri()).toBe(`http://${HOST}${BASE}/sso/callback`)

    await updateSettings({ publicUrl: 'https://family.example.com' })
    await start(user)
    expect(redirectUri()).toBe(`https://family.example.com${BASE}/sso/callback`)
  })
})
