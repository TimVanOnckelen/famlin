import { describe, it, expect } from 'vitest'
import { createHmac } from 'node:crypto'
import { config } from '../src/config.js'
import { createMediaToken, createUserToken, verifyMediaToken, verifyToken } from '../src/plugins/auth.js'

const user = { id: 'user-1', email: 'a@example.com', name: 'A', isAdmin: false, tokenVersion: 3 }

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

// A token built by hand, the way jsonwebtoken (used before jose) signed them.
function handSigned(claims: Record<string, unknown>, alg = 'HS256', hash = 'sha256') {
  const body = `${encode({ alg, typ: 'JWT' })}.${encode(claims)}`
  return `${body}.${createHmac(hash, config.JWT_SECRET).update(body).digest('base64url')}`
}

const now = () => Math.floor(Date.now() / 1000)

describe('session and media tokens', () => {
  it('round-trips a session token with its claims and a 30-day expiry', async () => {
    const decoded = await verifyToken(await createUserToken(user))
    expect(decoded).toMatchObject(user)
    const { iat, exp } = decoded as unknown as { iat: number; exp: number }
    expect(exp - iat).toBe(30 * 24 * 3600)
  })

  it('still accepts a token issued before the switch to jose', async () => {
    const legacy = handSigned({ ...user, iat: now() - 60, exp: now() + 3600 })
    expect(await verifyToken(legacy)).toMatchObject(user)
  })

  it('rejects an expired, tampered, unsigned or differently signed token', async () => {
    await expect(verifyToken(handSigned({ ...user, iat: now() - 7200, exp: now() - 3600 }))).rejects.toThrow()
    const valid = await createUserToken(user)
    await expect(verifyToken(valid.slice(0, -2) + (valid.endsWith('AA') ? 'BB' : 'AA'))).rejects.toThrow()
    const unsigned = `${encode({ alg: 'none', typ: 'JWT' })}.${encode({ ...user, exp: now() + 3600 })}.`
    await expect(verifyToken(unsigned)).rejects.toThrow()
    await expect(verifyToken(handSigned({ ...user, exp: now() + 3600 }, 'HS512', 'sha512'))).rejects.toThrow()
  })

  it('never accepts a media token as a session token, nor the reverse', async () => {
    const media = await createMediaToken(user.id, user.tokenVersion, { session: true })
    await expect(verifyToken(media)).rejects.toThrow()
    expect(await verifyMediaToken(media)).toEqual({ id: user.id, tokenVersion: 3, session: true })
    expect(await verifyMediaToken(await createUserToken(user))).toBeNull()
    expect(await verifyMediaToken('garbage')).toBeNull()
  })
})
