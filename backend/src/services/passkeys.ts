import { isIP } from 'node:net'
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type AuthenticatorTransport,
  type RegistrationResponseJSON,
} from '@simplewebauthn/server'
import { prisma } from '../db.js'
import { resolveBrandSettings } from './branding/index.js'
import type { ServerSettings } from './settings.js'

// Passkeys (WebAuthn, server feature `passkeys`): signing in with the
// device's own unlock (fingerprint, face, PIN) or a security key instead of
// a password. Opt-in twice over: the admin switches the `passkeysEnabled`
// setting on, and each member then adds a passkey themselves.
//
// A passkey belongs to one web address. The browser only offers it on the
// hostname it was made for, and the server only accepts a signature made for
// that hostname. That address is the `publicUrl` setting, never the
// request's Host header: it must be HTTPS and a name (no IP address), which
// is why the setting can't be switched on without it. A passkey made before
// `publicUrl` changed hostname stays in the list, marked unusable.
//
// Every ceremony demands user verification (the unlock), so a passkey is two
// factors in one and a passkey sign-in is not asked for a two-step code.

export const MAX_PASSKEYS_PER_USER = 10
const CHALLENGE_TTL_MS = 5 * 60_000

export interface PasskeyOrigin {
  origin: string
  rpId: string
}

// The address passkeys are bound to, or null when `publicUrl` can't carry
// them: unset, not HTTPS (plain http only for localhost, for development),
// or an IP address.
export function passkeyOrigin(publicUrl: string): PasskeyOrigin | null {
  let url: URL
  try {
    url = new URL(publicUrl)
  } catch {
    return null
  }
  const local = url.hostname === 'localhost'
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null
  if (isIP(url.hostname.replace(/^\[|\]$/g, ''))) return null
  return { origin: url.origin, rpId: url.hostname }
}

// Switched on by the admin and able to work.
export function activePasskeyOrigin(settings: ServerSettings): PasskeyOrigin | null {
  return settings.passkeysEnabled ? passkeyOrigin(settings.publicUrl) : null
}

export class PasskeyError extends Error {
  constructor(
    public code: 'passkeysDisabled' | 'passkeyChallengeExpired' | 'passkeyFailed' | 'passkeyLimit' | 'passkeyExists'
  ) {
    super(code)
  }
}

async function createChallenge(challenge: string, purpose: 'register' | 'login', userId: string | null) {
  // Abandoned ceremonies are swept here rather than by a job of their own.
  await prisma.passkeyChallenge.deleteMany({ where: { expiresAt: { lt: new Date() } } })
  const row = await prisma.passkeyChallenge.create({
    data: { challenge, purpose, userId, expiresAt: new Date(Date.now() + CHALLENGE_TTL_MS) },
  })
  return row.id
}

// Single-use: the row is gone whether or not what follows succeeds.
async function takeChallenge(id: string, purpose: 'register' | 'login', userId: string | null) {
  const row = await prisma.passkeyChallenge.findUnique({ where: { id } })
  if (!row) throw new PasskeyError('passkeyChallengeExpired')
  const taken = await prisma.passkeyChallenge.deleteMany({ where: { id } })
  if (taken.count !== 1 || row.purpose !== purpose || row.userId !== userId || row.expiresAt < new Date()) {
    throw new PasskeyError('passkeyChallengeExpired')
  }
  return row.challenge
}

export async function listPasskeys(userId: string, current: PasskeyOrigin | null) {
  const rows = await prisma.passkey.findMany({ where: { userId }, orderBy: { createdAt: 'asc' } })
  return rows.map((row) => ({
    id: row.id,
    name: row.name,
    createdAt: row.createdAt,
    lastUsedAt: row.lastUsedAt,
    // Synced to the member's other devices by their password manager.
    backedUp: row.backedUp,
    // False for a passkey made for another address than the server has now.
    usable: !!current && row.rpId === current.rpId,
  }))
}

export async function startPasskeyRegistration(
  user: { id: string; email: string; name: string },
  settings: ServerSettings,
  at: PasskeyOrigin
) {
  const existing = await prisma.passkey.findMany({ where: { userId: user.id } })
  if (existing.length >= MAX_PASSKEYS_PER_USER) throw new PasskeyError('passkeyLimit')
  const options = await generateRegistrationOptions({
    rpName: resolveBrandSettings(settings).name || 'Famlin',
    rpID: at.rpId,
    userID: new TextEncoder().encode(user.id),
    userName: user.email,
    userDisplayName: user.name,
    attestationType: 'none',
    // The same authenticator can't be added twice.
    excludeCredentials: existing
      .filter((row) => row.rpId === at.rpId)
      .map((row) => ({ id: row.credentialId, transports: row.transports as AuthenticatorTransport[] })),
    // Discoverable, so signing in needs no email first; verified, so the
    // passkey is two factors by itself.
    authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
  })
  return { challengeId: await createChallenge(options.challenge, 'register', user.id), options }
}

export async function finishPasskeyRegistration(args: {
  userId: string
  challengeId: string
  response: RegistrationResponseJSON
  name: string
  at: PasskeyOrigin
}) {
  const expectedChallenge = await takeChallenge(args.challengeId, 'register', args.userId)
  let verification
  try {
    verification = await verifyRegistrationResponse({
      response: args.response,
      expectedChallenge,
      expectedOrigin: args.at.origin,
      expectedRPID: args.at.rpId,
      requireUserVerification: true,
    })
  } catch {
    throw new PasskeyError('passkeyFailed')
  }
  const info = verification.registrationInfo
  if (!verification.verified || !info) throw new PasskeyError('passkeyFailed')
  if ((await prisma.passkey.count({ where: { userId: args.userId } })) >= MAX_PASSKEYS_PER_USER) {
    throw new PasskeyError('passkeyLimit')
  }
  if (await prisma.passkey.findUnique({ where: { credentialId: info.credential.id }, select: { id: true } })) {
    throw new PasskeyError('passkeyExists')
  }
  return prisma.passkey.create({
    data: {
      userId: args.userId,
      credentialId: info.credential.id,
      publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
      counter: info.credential.counter,
      transports: info.credential.transports ?? [],
      backedUp: info.credentialBackedUp,
      rpId: args.at.rpId,
      name: args.name,
    },
  })
}

// Sign-in starts without knowing who it is: the browser shows the passkeys
// it holds for this address and the chosen one says which account.
export async function startPasskeyLogin(at: PasskeyOrigin) {
  const options = await generateAuthenticationOptions({ rpID: at.rpId, userVerification: 'required' })
  return { challengeId: await createChallenge(options.challenge, 'login', null), options }
}

// The user the passkey belongs to. Every failure is the same PasskeyError,
// so a caller can't tell an unknown passkey from a bad signature.
export async function finishPasskeyLogin(args: {
  challengeId: string
  response: AuthenticationResponseJSON
  at: PasskeyOrigin
}) {
  const expectedChallenge = await takeChallenge(args.challengeId, 'login', null)
  const passkey = await prisma.passkey.findUnique({
    where: { credentialId: args.response.id },
    include: { user: true },
  })
  if (!passkey || passkey.rpId !== args.at.rpId) throw new PasskeyError('passkeyFailed')
  let verification
  try {
    verification = await verifyAuthenticationResponse({
      response: args.response,
      expectedChallenge,
      expectedOrigin: args.at.origin,
      expectedRPID: args.at.rpId,
      requireUserVerification: true,
      credential: {
        id: passkey.credentialId,
        publicKey: new Uint8Array(Buffer.from(passkey.publicKey, 'base64url')),
        counter: passkey.counter,
        transports: passkey.transports as AuthenticatorTransport[],
      },
    })
  } catch {
    // Includes a signature counter that went backwards (a cloned key).
    throw new PasskeyError('passkeyFailed')
  }
  if (!verification.verified) throw new PasskeyError('passkeyFailed')
  await prisma.passkey.update({
    where: { id: passkey.id },
    data: {
      counter: verification.authenticationInfo.newCounter,
      backedUp: verification.authenticationInfo.credentialBackedUp,
      lastUsedAt: new Date(),
    },
  })
  return passkey.user
}

export async function deletePasskey(userId: string, id: string): Promise<boolean> {
  return (await prisma.passkey.deleteMany({ where: { id, userId } })).count > 0
}

export async function deleteAllPasskeys(userId: string): Promise<number> {
  return (await prisma.passkey.deleteMany({ where: { userId } })).count
}
