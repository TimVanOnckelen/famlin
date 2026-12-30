import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { passkeyOrigin } from '../src/services/passkeys.js'
import { updateSettings } from '../src/services/settings.js'
import { buildTestApp, createUser, authHeader } from './helpers.js'
import { createVirtualAuthenticator, type VirtualPasskey } from './passkeyAuthenticator.js'

const ORIGIN = 'https://famlin.example.com'
const PASSWORD = 'correct-horse-1'

describe('passkeyOrigin', () => {
  it('needs an https address with a name', () => {
    expect(passkeyOrigin('https://famlin.example.com')).toEqual({ origin: ORIGIN, rpId: 'famlin.example.com' })
    expect(passkeyOrigin('https://famlin.example.com:8443')?.rpId).toBe('famlin.example.com')
    expect(passkeyOrigin('http://localhost:3000')?.rpId).toBe('localhost')
    expect(passkeyOrigin('')).toBeNull()
    expect(passkeyOrigin('http://famlin.example.com')).toBeNull()
    expect(passkeyOrigin('https://192.168.1.10')).toBeNull()
    expect(passkeyOrigin('https://[::1]')).toBeNull()
  })
})

describe('passkeys', () => {
  let app: FastifyInstance
  const authenticator = createVirtualAuthenticator(ORIGIN)
  type TestUser = Awaited<ReturnType<typeof createUser>>

  beforeAll(async () => {
    app = await buildTestApp()
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(async () => {
    await updateSettings({ publicUrl: ORIGIN, passkeysEnabled: true })
  })

  // Each request from its own address, so the per-address limits stay out of the way.
  let address = 0
  const call = (method: 'GET' | 'POST' | 'DELETE', url: string, user?: TestUser, payload?: object) =>
    app.inject({
      method,
      url: `/api/auth/passkeys${url}`,
      remoteAddress: `10.5.${Math.floor(++address / 250)}.${address % 250}`,
      ...(user ? { headers: authHeader(user) } : {}),
      ...(payload ? { payload } : {}),
    })

  async function addPasskey(user: TestUser, name = 'Laptop'): Promise<VirtualPasskey> {
    const start = await call('POST', '/register/options', user, { currentPassword: PASSWORD })
    expect(start.statusCode).toBe(200)
    const { challengeId, options } = start.json()
    const { passkey, response } = authenticator.register(options)
    const finish = await call('POST', '/register/verify', user, { challengeId, response, name })
    expect(finish.statusCode).toBe(200)
    return passkey
  }

  async function signIn(passkey: VirtualPasskey, extra: object = {}) {
    const { challengeId, options } = (await call('POST', '/login/options')).json()
    return call('POST', '/login/verify', undefined, {
      challengeId,
      response: authenticator.login(passkey, options),
      ...extra,
    })
  }

  it('is off until the admin switches it on', async () => {
    await updateSettings({ passkeysEnabled: false })
    const user = await createUser({ password: PASSWORD })
    expect((await call('GET', '/config')).json()).toEqual({ enabled: false })
    const refused = await call('POST', '/login/options')
    expect(refused.statusCode).toBe(403)
    expect(refused.json().code).toBe('passkeysDisabled')
    expect((await call('POST', '/register/options', user, { currentPassword: PASSWORD })).statusCode).toBe(403)

    await updateSettings({ passkeysEnabled: true })
    expect((await call('GET', '/config')).json()).toEqual({ enabled: true, origin: ORIGIN })
  })

  it('adds a passkey after the password, and signs in with it', async () => {
    const user = await createUser({ password: PASSWORD, name: 'Ann' })
    const noPassword = await call('POST', '/register/options', user, {})
    expect(noPassword.statusCode).toBe(403)
    expect(noPassword.json().code).toBe('currentPasswordIncorrect')

    const passkey = await addPasskey(user, 'Ann’s phone')
    const list = (await call('GET', '/', user)).json()
    expect(list.items).toHaveLength(1)
    expect(list.items[0]).toMatchObject({ name: 'Ann’s phone', usable: true, lastUsedAt: null })

    const login = await signIn(passkey)
    expect(login.statusCode).toBe(200)
    expect(login.json().user.id).toBe(user.id)
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${login.json().token}` },
    })
    expect(me.statusCode).toBe(200)
    expect((await call('GET', '/', user)).json().items[0].lastUsedAt).not.toBeNull()
  })

  it('is not asked for a two-step code: the passkey is both factors', async () => {
    const user = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)
    await prisma.userTwoFactor.create({ data: { userId: user.id, secret: 'v1.x', enabledAt: new Date() } })
    expect((await signIn(passkey)).statusCode).toBe(200)
  })

  it('refuses a challenge used twice, an unknown passkey and a response without user verification', async () => {
    const user = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)

    const { challengeId, options } = (await call('POST', '/login/options')).json()
    const response = authenticator.login(passkey, options)
    expect((await call('POST', '/login/verify', undefined, { challengeId, response })).statusCode).toBe(200)
    const replay = await call('POST', '/login/verify', undefined, { challengeId, response })
    expect(replay.statusCode).toBe(400)
    expect(replay.json().code).toBe('passkeyChallengeExpired')

    const stranger = authenticator.register({ challenge: 'x' }).passkey
    const unknown = await signIn(stranger)
    expect(unknown.statusCode).toBe(401)
    expect(unknown.json().code).toBe('passkeyFailed')

    const next = (await call('POST', '/login/options')).json()
    const unverified = await call('POST', '/login/verify', undefined, {
      challengeId: next.challengeId,
      response: authenticator.login(passkey, next.options, { userVerified: false }),
    })
    expect(unverified.statusCode).toBe(401)
  })

  it('refuses a signature made for another address', async () => {
    const user = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)
    const phishing = createVirtualAuthenticator('https://famlin.example.net', 'famlin.example.com')
    const { challengeId, options } = (await call('POST', '/login/options')).json()
    const res = await call('POST', '/login/verify', undefined, {
      challengeId,
      response: phishing.login(passkey, options),
    })
    expect(res.statusCode).toBe(401)
  })

  it('hands the mobile app a one-time code instead of the session', async () => {
    const user = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)
    const login = await signIn(passkey, { handoff: true })
    expect(login.json().token).toBeUndefined()
    const redeem = () =>
      app.inject({ method: 'POST', url: '/api/auth/oidc/mobile-handoff', payload: { code: login.json().handoff } })
    const first = await redeem()
    expect(first.statusCode).toBe(200)
    expect(first.json().user.id).toBe(user.id)
    expect((await redeem()).statusCode).toBe(400)
  })

  it("lets a member remove their own passkey, never someone else's, and not with an API token", async () => {
    const user = await createUser({ password: PASSWORD })
    const other = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)
    const { id } = (await call('GET', '/', user)).json().items[0]

    expect((await call('DELETE', `/${id}`, other)).statusCode).toBe(404)
    const token = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(user),
      payload: { name: 'script' },
    })
    const viaToken = await app.inject({
      method: 'GET',
      url: '/api/auth/passkeys',
      headers: { authorization: `Bearer ${token.json().token}` },
    })
    expect(viaToken.statusCode).toBe(403)

    expect((await call('DELETE', `/${id}`, user)).statusCode).toBe(200)
    expect((await signIn(passkey)).statusCode).toBe(401)
  })

  it('makes the admin set an https address first, and switch passkeys off before moving', async () => {
    const admin = await createUser({ isAdmin: true })
    const patch = (payload: object) =>
      app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: authHeader(admin), payload })
    await updateSettings({ publicUrl: '', passkeysEnabled: false })

    const noAddress = await patch({ passkeysEnabled: true })
    expect(noAddress.statusCode).toBe(400)
    expect(noAddress.json().code).toBe('passkeysNeedPublicUrl')
    expect((await patch({ passkeysEnabled: true, publicUrl: 'https://192.168.1.10' })).statusCode).toBe(400)
    expect((await patch({ passkeysEnabled: true, publicUrl: ORIGIN })).statusCode).toBe(200)

    expect((await patch({ publicUrl: '' })).statusCode).toBe(400)
    expect((await patch({ publicUrl: 'https://other.example.com' })).statusCode).toBe(400)
    // Another setting saved alongside is fine, and so is moving once they're off.
    expect((await patch({ defaultLanguage: 'nl' })).statusCode).toBe(200)
    expect((await patch({ passkeysEnabled: false, publicUrl: 'https://other.example.com' })).statusCode).toBe(200)
    await patch({ defaultLanguage: 'en' })
  })

  it('marks a passkey made for an earlier address as unusable', async () => {
    const user = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)
    await updateSettings({ publicUrl: 'https://moved.example.org' })
    expect((await call('GET', '/', user)).json().items[0].usable).toBe(false)
    expect((await signIn(passkey)).statusCode).toBe(401)
  })

  it('shows an admin who has passkeys and lets them remove them all', async () => {
    const admin = await createUser({ isAdmin: true })
    const user = await createUser({ password: PASSWORD })
    const passkey = await addPasskey(user)
    const list = await app.inject({ method: 'GET', url: '/api/admin/users', headers: authHeader(admin) })
    const listed = (list.json().items as { id: string; passkeyCount: number }[]).find((u) => u.id === user.id)
    expect(listed?.passkeyCount).toBe(1)

    const asMember = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${user.id}/passkeys`,
      headers: authHeader(user),
    })
    expect(asMember.statusCode).toBe(403)
    const reset = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${user.id}/passkeys`,
      headers: authHeader(admin),
    })
    expect(reset.json()).toEqual({ success: true, removed: 1 })
    expect((await signIn(passkey)).statusCode).toBe(401)
  })
})
