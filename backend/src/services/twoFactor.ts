import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto'
import { prisma } from '../db.js'
import { openText, sealText } from './personalImmich/crypto.js'

// Two-step verification for password sign-in (server feature
// `twoFactorAuth`): a time-based one-time code (TOTP, RFC 6238) from an
// authenticator app, plus one-time recovery codes.
//
// It guards the password login only. Sign-in through the family's identity
// provider (OIDC) or Apple is not asked for a code: the provider is where a
// second step belongs there. API tokens are unaffected, like a password
// change.

const SECRET_PURPOSE = 'famlin/totp-secret/v1'
const STEP_SECONDS = 30
const DIGITS = 6
// Codes for the step before and after the current one are accepted, for
// clocks that are a little off.
const WINDOW = 1
export const RECOVERY_CODE_COUNT = 10
export const MAX_FAILED_ATTEMPTS = 5
export const LOCK_MINUTES = 15

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

export function base32Encode(bytes: Uint8Array): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of bytes) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

export function base32Decode(text: string): Buffer {
  let bits = 0
  let value = 0
  const out: number[] = []
  for (const char of text.toUpperCase().replace(/[\s=-]/g, '')) {
    const index = BASE32.indexOf(char)
    if (index < 0) throw new Error('Invalid base32')
    value = (value << 5) | index
    bits += 5
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255)
      bits -= 8
    }
  }
  return Buffer.from(out)
}

export function totpStep(now = Date.now()): number {
  return Math.floor(now / 1000 / STEP_SECONDS)
}

// The code for one 30-second step (HOTP with the step as counter, RFC 4226).
export function totpCode(secretBase32: string, step: number): string {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(step))
  const digest = createHmac('sha1', base32Decode(secretBase32)).update(counter).digest()
  const offset = digest[digest.length - 1] & 15
  const binary = digest.readUInt32BE(offset) & 0x7fffffff
  return String(binary % 10 ** DIGITS).padStart(DIGITS, '0')
}

// The step a code is valid for, newer than `afterStep`, or null.
export function matchTotp(secretBase32: string, code: string, afterStep: number, now = Date.now()): number | null {
  const given = Buffer.from(code)
  const current = totpStep(now)
  for (let step = current - WINDOW; step <= current + WINDOW; step++) {
    if (step <= afterStep) continue
    const expected = Buffer.from(totpCode(secretBase32, step))
    if (expected.length === given.length && timingSafeEqual(expected, given)) return step
  }
  return null
}

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20))
}

export function otpauthUrl(secret: string, account: string, issuer: string): string {
  const label = `${encodeURIComponent(issuer)}:${encodeURIComponent(account)}`
  const params = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: String(DIGITS), period: '30' })
  return `otpauth://totp/${label}?${params.toString()}`
}

// Recovery codes look like `k7m2-x9qd-4hbn`: easy to tell from a 6-digit
// code, with no characters that read alike.
const RECOVERY_ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789'

function generateRecoveryCode(): string {
  const group = () => Array.from({ length: 4 }, () => RECOVERY_ALPHABET[randomInt(RECOVERY_ALPHABET.length)]).join('')
  return `${group()}-${group()}-${group()}`
}

function normalizeRecoveryCode(code: string): string {
  return code.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function hashRecoveryCode(code: string): string {
  return createHash('sha256').update(normalizeRecoveryCode(code)).digest('hex')
}

function newRecoveryCodes(): { plain: string[]; hashed: string[] } {
  const plain = Array.from({ length: RECOVERY_CODE_COUNT }, generateRecoveryCode)
  return { plain, hashed: plain.map(hashRecoveryCode) }
}

const isTotpShaped = (code: string) => /^\d{6}$/.test(code)

export async function getTwoFactorStatus(userId: string) {
  const row = await prisma.userTwoFactor.findUnique({ where: { userId } })
  const enabled = !!row?.enabledAt
  return {
    enabled,
    enabledAt: row?.enabledAt ?? null,
    recoveryCodesLeft: enabled ? row!.recoveryCodes.length : 0,
  }
}

export async function isTwoFactorEnabled(userId: string): Promise<boolean> {
  const row = await prisma.userTwoFactor.findUnique({ where: { userId }, select: { enabledAt: true } })
  return !!row?.enabledAt
}

export class TwoFactorError extends Error {
  constructor(public code: 'twoFactorAlreadyEnabled' | 'twoFactorNotStarted' | 'twoFactorNotEnabled') {
    super(code)
  }
}

// Starts (or restarts) setup: a fresh secret that only counts once a code
// from it has been confirmed with enableTwoFactor().
export async function startTwoFactorSetup(userId: string): Promise<{ secret: string }> {
  const existing = await prisma.userTwoFactor.findUnique({ where: { userId } })
  if (existing?.enabledAt) throw new TwoFactorError('twoFactorAlreadyEnabled')
  const secret = generateTotpSecret()
  const data = {
    secret: sealText(SECRET_PURPOSE, userId, secret),
    recoveryCodes: [],
    lastUsedStep: 0,
    failedAttempts: 0,
    lockedUntil: null,
  }
  await prisma.userTwoFactor.upsert({ where: { userId }, create: { userId, ...data }, update: data })
  return { secret }
}

// Confirms setup with a code from the authenticator app. Returns the
// recovery codes, shown this once, or null when the code is wrong.
export async function enableTwoFactor(userId: string, code: string): Promise<string[] | null> {
  const row = await prisma.userTwoFactor.findUnique({ where: { userId } })
  if (!row) throw new TwoFactorError('twoFactorNotStarted')
  if (row.enabledAt) throw new TwoFactorError('twoFactorAlreadyEnabled')
  const secret = openText(SECRET_PURPOSE, userId, row.secret)
  const step = secret ? matchTotp(secret, code.trim(), 0) : null
  if (step === null) return null
  const codes = newRecoveryCodes()
  await prisma.userTwoFactor.update({
    where: { userId },
    data: {
      enabledAt: new Date(),
      recoveryCodes: codes.hashed,
      lastUsedStep: step,
      failedAttempts: 0,
      lockedUntil: null,
    },
  })
  return codes.plain
}

export type TwoFactorCheck = 'ok' | 'invalid' | 'locked'

// Checks a sign-in code: a 6-digit code from the app, or a recovery code
// (used up by this). Wrong codes count towards a temporary lock, so a
// password alone can't be used to guess through all the codes. Only call
// this once the password has been verified.
export async function verifyTwoFactorCode(userId: string, rawCode: string): Promise<TwoFactorCheck> {
  const row = await prisma.userTwoFactor.findUnique({ where: { userId } })
  if (!row?.enabledAt) return 'ok'
  if (row.lockedUntil && row.lockedUntil > new Date()) return 'locked'
  const code = rawCode.trim()

  if (isTotpShaped(code)) {
    // Unreadable after a changed JWT_SECRET: only a recovery code (or an
    // admin reset) gets the member in then.
    const secret = openText(SECRET_PURPOSE, userId, row.secret)
    const step = secret ? matchTotp(secret, code, row.lastUsedStep) : null
    if (step !== null) {
      // Conditional on the step still being unused, so the same code can't
      // be accepted twice by two requests racing each other.
      const used = await prisma.userTwoFactor.updateMany({
        where: { userId, lastUsedStep: { lt: step } },
        data: { lastUsedStep: step, failedAttempts: 0, lockedUntil: null },
      })
      if (used.count === 1) return 'ok'
    }
  } else {
    const hash = hashRecoveryCode(code)
    if (row.recoveryCodes.includes(hash)) {
      const used = await prisma.userTwoFactor.updateMany({
        where: { userId, recoveryCodes: { has: hash } },
        data: {
          recoveryCodes: row.recoveryCodes.filter((stored) => stored !== hash),
          failedAttempts: 0,
          lockedUntil: null,
        },
      })
      if (used.count === 1) return 'ok'
    }
  }

  const failedAttempts = row.failedAttempts + 1
  const lock = failedAttempts >= MAX_FAILED_ATTEMPTS
  await prisma.userTwoFactor.update({
    where: { userId },
    data: {
      failedAttempts: lock ? 0 : failedAttempts,
      lockedUntil: lock ? new Date(Date.now() + LOCK_MINUTES * 60_000) : null,
    },
  })
  return 'invalid'
}

export async function regenerateRecoveryCodes(userId: string): Promise<string[]> {
  const row = await prisma.userTwoFactor.findUnique({ where: { userId }, select: { enabledAt: true } })
  if (!row?.enabledAt) throw new TwoFactorError('twoFactorNotEnabled')
  const codes = newRecoveryCodes()
  await prisma.userTwoFactor.update({ where: { userId }, data: { recoveryCodes: codes.hashed } })
  return codes.plain
}

// Turns two-step verification off (also discards an unfinished setup).
export async function removeTwoFactor(userId: string): Promise<boolean> {
  const removed = await prisma.userTwoFactor.deleteMany({ where: { userId } })
  return removed.count > 0
}
