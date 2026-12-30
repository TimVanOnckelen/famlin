import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import {
  LOCK_MINUTES,
  MAX_FAILED_ATTEMPTS,
  RECOVERY_CODE_COUNT,
  base32Decode,
  base32Encode,
  matchTotp,
  totpCode,
  totpStep,
} from '../src/services/twoFactor.js'
import { buildTestApp, createUser, authHeader } from './helpers.js'

const PASSWORD = 'correct-horse-1'

describe('TOTP codes', () => {
  // RFC 6238 appendix B, SHA-1, secret "12345678901234567890" (8 digits there, the last 6 here).
  const secret = base32Encode(Buffer.from('12345678901234567890'))

  it('matches the RFC 6238 test vectors', () => {
    expect(totpCode(secret, Math.floor(59 / 30))).toBe('287082')
    expect(totpCode(secret, Math.floor(1111111109 / 30))).toBe('081804')
    expect(totpCode(secret, Math.floor(2000000000 / 30))).toBe('279037')
  })

  it('round-trips base32', () => {
    expect(base32Decode(secret).toString()).toBe('12345678901234567890')
    expect(base32Decode('mzxw 6ytb').toString()).toBe('fooba')
  })

  it('accepts one step either side, and never a step already used', () => {
    const now = 1_700_000_000_000
    const step = totpStep(now)
    expect(matchTotp(secret, totpCode(secret, step), 0, now)).toBe(step)
    expect(matchTotp(secret, totpCode(secret, step - 1), 0, now)).toBe(step - 1)
    expect(matchTotp(secret, totpCode(secret, step + 1), 0, now)).toBe(step + 1)
    expect(matchTotp(secret, totpCode(secret, step - 2), 0, now)).toBeNull()
    expect(matchTotp(secret, totpCode(secret, step), step, now)).toBeNull()
  })
})

describe('two-step verification', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  type TestUser = Awaited<ReturnType<typeof createUser>>

  // Each request comes from its own address, so the per-address limits on
  // /login and the 2fa routes don't get in the way of what is being tested.
  let address = 0
  const post = (user: TestUser, url: string, payload: object) =>
    app.inject({
      method: 'POST',
      url: `/api/auth/2fa${url}`,
      headers: authHeader(user),
      remoteAddress: `10.4.${Math.floor(++address / 250)}.${address % 250}`,
      payload,
    })
  const login = (user: TestUser, totpCode?: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: `10.1.${Math.floor(++address / 250)}.${address % 250}`,
      payload: { email: user.email, password: PASSWORD, ...(totpCode ? { totpCode } : {}) },
    })
  // A code for a step the server hasn't seen used yet.
  const freshCode = async (user: TestUser, secret: string) => {
    const row = await prisma.userTwoFactor.findUniqueOrThrow({ where: { userId: user.id } })
    const step = Math.max(totpStep(), row.lastUsedStep + 1)
    expect(step - totpStep()).toBeLessThanOrEqual(1)
    return totpCode(secret, step)
  }

  async function enrol(user: TestUser) {
    const setup = await post(user, '/setup', { currentPassword: PASSWORD })
    expect(setup.statusCode).toBe(200)
    const { secret, otpauthUrl } = setup.json()
    const enable = await post(user, '/enable', { code: totpCode(secret, totpStep()) })
    expect(enable.statusCode).toBe(200)
    return { secret, otpauthUrl, recoveryCodes: enable.json().recoveryCodes as string[] }
  }

  it('is set up in two steps and only counts once a code is confirmed', async () => {
    const user = await createUser({ password: PASSWORD })
    const status = () => app.inject({ method: 'GET', url: '/api/auth/2fa', headers: authHeader(user) })
    expect((await status()).json()).toMatchObject({ available: true, enabled: false })

    expect((await post(user, '/setup', { currentPassword: 'wrong' })).statusCode).toBe(403)
    const setup = await post(user, '/setup', { currentPassword: PASSWORD })
    const { secret, otpauthUrl } = setup.json()
    expect(otpauthUrl).toContain(`secret=${secret}`)
    expect(otpauthUrl).toContain(encodeURIComponent(user.email))

    // Not confirmed yet: signing in needs no code.
    expect((await login(user)).statusCode).toBe(200)
    expect((await status()).json().enabled).toBe(false)

    expect((await post(user, '/enable', { code: '000000' })).statusCode).toBe(403)
    const enable = await post(user, '/enable', { code: totpCode(secret, totpStep()) })
    expect(enable.json().recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT)
    expect((await status()).json()).toMatchObject({ enabled: true, recoveryCodesLeft: RECOVERY_CODE_COUNT })

    // The secret is stored encrypted, the recovery codes hashed.
    const row = await prisma.userTwoFactor.findUniqueOrThrow({ where: { userId: user.id } })
    expect(row.secret).not.toContain(secret)
    expect(row.recoveryCodes).not.toContain(enable.json().recoveryCodes[0])
  })

  it('asks for a code at sign-in and refuses a wrong or replayed one', async () => {
    const user = await createUser({ password: PASSWORD })
    const { secret } = await enrol(user)

    const without = await login(user)
    expect(without.statusCode).toBe(401)
    expect(without.json().code).toBe('twoFactorRequired')
    expect(without.json().token).toBeUndefined()

    const wrong = await login(user, '000000')
    expect(wrong.statusCode).toBe(401)
    expect(wrong.json().code).toBe('twoFactorInvalid')

    const code = await freshCode(user, secret)
    const ok = await login(user, code)
    expect(ok.statusCode).toBe(200)
    expect(ok.json().token).toBeTruthy()

    const replay = await login(user, code)
    expect(replay.statusCode).toBe(401)
    expect(replay.json().code).toBe('twoFactorInvalid')
  })

  it('accepts the code typed right after the password, for an app without a code field', async () => {
    const user = await createUser({ password: PASSWORD })
    const { secret } = await enrol(user)
    const attempt = (password: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: `10.2.0.${++address % 250}`,
        payload: { email: user.email, password },
      })
    expect((await attempt(`${PASSWORD}${await freshCode(user, secret)}`)).statusCode).toBe(200)
    const wrongCode = await attempt(`${PASSWORD}000000`)
    expect(wrongCode.statusCode).toBe(401)
    expect(wrongCode.json().code).toBe('twoFactorInvalid')

    // Without a second step the password is the password, digits and all.
    const plain = await createUser({ password: 'ends-in-digits-123456' })
    const plainLogin = (password: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: `10.3.0.${++address % 250}`,
        payload: { email: plain.email, password },
      })
    expect((await plainLogin('ends-in-digits-123456')).statusCode).toBe(200)
    expect((await plainLogin('ends-in-digits-123456654321')).statusCode).toBe(401)
  })

  it('never reveals that an account has a second step to someone without the password', async () => {
    const user = await createUser({ password: PASSWORD })
    await enrol(user)
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '10.9.9.9',
      payload: { email: user.email, password: 'not-the-password' },
    })
    expect(res.statusCode).toBe(401)
    expect(res.json().code).toBeUndefined()
  })

  it('accepts each recovery code once', async () => {
    const user = await createUser({ password: PASSWORD })
    const { recoveryCodes } = await enrol(user)
    expect((await login(user, recoveryCodes[0].toUpperCase())).statusCode).toBe(200)
    expect((await login(user, recoveryCodes[0])).statusCode).toBe(401)
    const row = await prisma.userTwoFactor.findUniqueOrThrow({ where: { userId: user.id } })
    expect(row.recoveryCodes).toHaveLength(RECOVERY_CODE_COUNT - 1)
  })

  it('locks after too many wrong codes, even for the right one', async () => {
    const user = await createUser({ password: PASSWORD })
    const { secret } = await enrol(user)
    for (let i = 0; i < MAX_FAILED_ATTEMPTS; i++) expect((await login(user, '000000')).statusCode).toBe(401)
    const locked = await login(user, await freshCode(user, secret))
    expect(locked.statusCode).toBe(429)
    expect(locked.json().code).toBe('twoFactorLocked')

    await prisma.userTwoFactor.update({
      where: { userId: user.id },
      data: { lockedUntil: new Date(Date.now() - (LOCK_MINUTES + 1) * 60_000) },
    })
    expect((await login(user, await freshCode(user, secret))).statusCode).toBe(200)
  })

  it('takes the password and a code to switch off or to get new recovery codes', async () => {
    const user = await createUser({ password: PASSWORD })
    const { secret, recoveryCodes } = await enrol(user)

    const fresh = await post(user, '/recovery-codes', {
      currentPassword: PASSWORD,
      code: await freshCode(user, secret),
    })
    expect(fresh.statusCode).toBe(200)
    expect(fresh.json().recoveryCodes).not.toContain(recoveryCodes[0])
    // The old ones are gone.
    expect((await login(user, recoveryCodes[0])).statusCode).toBe(401)

    expect((await post(user, '/disable', { currentPassword: 'wrong', code: '000000' })).statusCode).toBe(403)
    const badCode = await post(user, '/disable', { currentPassword: PASSWORD, code: '000000' })
    expect(badCode.statusCode).toBe(403)
    expect(badCode.json().code).toBe('twoFactorInvalid')

    const off = await post(user, '/disable', { currentPassword: PASSWORD, code: fresh.json().recoveryCodes[0] })
    expect(off.json()).toEqual({ enabled: false })
    expect((await login(user)).statusCode).toBe(200)
  })

  it('is out of reach of an API token', async () => {
    const user = await createUser({ password: PASSWORD })
    const created = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(user),
      payload: { name: 'script' },
    })
    const headers = { authorization: `Bearer ${created.json().token}` }
    expect((await app.inject({ method: 'GET', url: '/api/auth/2fa', headers })).statusCode).toBe(403)
    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/2fa/setup',
      headers,
      payload: { currentPassword: PASSWORD },
    })
    expect(setup.statusCode).toBe(403)
  })

  it('is not offered to an account without a password', async () => {
    const user = await createUser()
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: null } })
    const status = await app.inject({ method: 'GET', url: '/api/auth/2fa', headers: authHeader(user) })
    expect(status.json().available).toBe(false)
    const setup = await post(user, '/setup', { currentPassword: PASSWORD })
    expect(setup.statusCode).toBe(400)
  })

  it('lets a signed-in admin reset it for a member, and shows who has it on', async () => {
    const admin = await createUser({ isAdmin: true })
    const user = await createUser({ password: PASSWORD })
    await enrol(user)

    const list = await app.inject({ method: 'GET', url: '/api/admin/users', headers: authHeader(admin) })
    const listed = (list.json().items as { id: string; twoFactorEnabled: boolean }[]).find((u) => u.id === user.id)
    expect(listed?.twoFactorEnabled).toBe(true)

    const notAdmin = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${user.id}/two-factor`,
      headers: authHeader(user),
    })
    expect(notAdmin.statusCode).toBe(403)

    const reset = await app.inject({
      method: 'DELETE',
      url: `/api/admin/users/${user.id}/two-factor`,
      headers: authHeader(admin),
    })
    expect(reset.statusCode).toBe(200)
    expect((await login(user)).statusCode).toBe(200)
  })
})
