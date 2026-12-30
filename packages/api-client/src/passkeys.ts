import { api } from './client'
import type { LoginResponse } from './auth'

// Passkeys (server feature `passkeys`): signing in with the device's own
// unlock or a security key instead of a password. Off until the server's
// admin switches it on (fetchPasskeyConfig), and then opt-in per member.
//
// This module is only the HTTP side. The WebAuthn ceremony itself is the
// browser's (`@simplewebauthn/browser` in the web app and the admin panel):
// `options` goes into it as-is and what comes out is the `response` to send
// back. The mobile app has no ceremony of its own; it opens the web app's
// /mobile-passkey page in the system browser and redeems the one-time code
// that page hands back (finishPasskeyLoginForHandoff + the OIDC mobile
// handoff).

export interface Passkey {
  id: string
  // The member's own label, e.g. "Laptop".
  name: string
  createdAt: string
  lastUsedAt: string | null
  // Synced to the member's other devices by their password manager.
  backedUp: boolean
  // False for a passkey made for another address than the server has now.
  usable: boolean
}

export interface PasskeyList {
  // Whether the admin has passkeys switched on. Existing passkeys stay
  // listed (and removable) while it is off.
  enabled: boolean
  items: Passkey[]
}

// One WebAuthn ceremony in progress: `options` for the browser, `challengeId`
// to send back with its answer. Valid for five minutes, once.
export interface PasskeyCeremony<Options = unknown> {
  challengeId: string
  options: Options
}

export type PasskeyErrorCode =
  | 'passkeysDisabled'
  | 'passkeyChallengeExpired'
  | 'passkeyFailed'
  | 'passkeyLimit'
  | 'passkeyExists'
  | 'currentPasswordIncorrect'

export function passkeyErrorCode(error: unknown): PasskeyErrorCode | null {
  const code = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code
  return typeof code === 'string' && (code.startsWith('passkey') || code === 'currentPasswordIncorrect')
    ? (code as PasskeyErrorCode)
    : null
}

// Public: whether to offer "Sign in with a passkey" on a sign-in screen.
// `origin` is the one address passkeys work at (the server's public address).
export interface PasskeyConfig {
  enabled: boolean
  origin?: string
}

export async function fetchPasskeyConfig(): Promise<PasskeyConfig> {
  // requires-feature: passkeys
  const response = await api.get<PasskeyConfig>('/auth/passkeys/config')
  return response.data
}

export async function startPasskeyLogin<Options = unknown>(): Promise<PasskeyCeremony<Options>> {
  // requires-feature: passkeys
  const response = await api.post<PasskeyCeremony<Options>>('/auth/passkeys/login/options')
  return response.data
}

export async function finishPasskeyLogin(challengeId: string, credential: unknown): Promise<LoginResponse> {
  // requires-feature: passkeys
  const response = await api.post<LoginResponse>('/auth/passkeys/login/verify', { challengeId, response: credential })
  return response.data
}

// For the mobile app's browser detour: a one-time code instead of the
// session, redeemed by the app at POST /auth/oidc/mobile-handoff.
export async function finishPasskeyLoginForHandoff(challengeId: string, credential: unknown): Promise<string> {
  // requires-feature: passkeys
  const response = await api.post<{ handoff: string }>('/auth/passkeys/login/verify', {
    challengeId,
    response: credential,
    handoff: true,
  })
  return response.data.handoff
}

export async function fetchPasskeys(): Promise<PasskeyList> {
  // requires-feature: passkeys
  const response = await api.get<PasskeyList>('/auth/passkeys')
  return response.data
}

// `currentPassword` is required for an account that has a password.
export async function startPasskeyRegistration<Options = unknown>(
  currentPassword?: string
): Promise<PasskeyCeremony<Options>> {
  // requires-feature: passkeys
  const response = await api.post<PasskeyCeremony<Options>>('/auth/passkeys/register/options', { currentPassword })
  return response.data
}

export async function finishPasskeyRegistration(
  challengeId: string,
  credential: unknown,
  name: string
): Promise<PasskeyList> {
  // requires-feature: passkeys
  const response = await api.post<PasskeyList>('/auth/passkeys/register/verify', {
    challengeId,
    response: credential,
    name,
  })
  return response.data
}

export async function deletePasskey(id: string): Promise<void> {
  // requires-feature: passkeys
  await api.delete(`/auth/passkeys/${encodeURIComponent(id)}`)
}
