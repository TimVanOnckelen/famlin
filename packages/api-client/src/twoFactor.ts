import { api } from './client'

// Two-step verification for password sign-in (server feature
// `twoFactorAuth`): a 6-digit code from an authenticator app, with one-time
// recovery codes as the way back in. Every call here needs a signed-in
// session; an API token gets a 403.

export interface TwoFactorStatus {
  // False for an account without a password (it signs in through the
  // family's identity provider, which has its own second step).
  available: boolean
  enabled: boolean
  enabledAt: string | null
  recoveryCodesLeft: number
}

export interface TwoFactorSetup {
  // Base32, for typing into an authenticator app by hand.
  secret: string
  // The same as an `otpauth://` link, to show as a QR code.
  otpauthUrl: string
}

export type TwoFactorErrorCode =
  | 'twoFactorRequired'
  | 'twoFactorInvalid'
  | 'twoFactorLocked'
  | 'twoFactorAlreadyEnabled'
  | 'twoFactorNotStarted'
  | 'twoFactorNotEnabled'
  | 'currentPasswordIncorrect'

// The server's `code` for a refused sign-in or two-step request, if any.
// `twoFactorRequired` on a password sign-in means: ask for the code and send
// loginWithPassword() again with it.
export function twoFactorErrorCode(error: unknown): TwoFactorErrorCode | null {
  const code = (error as { response?: { data?: { code?: unknown } } } | null)?.response?.data?.code
  return typeof code === 'string' && (code.startsWith('twoFactor') || code === 'currentPasswordIncorrect')
    ? (code as TwoFactorErrorCode)
    : null
}

export async function fetchTwoFactorStatus(): Promise<TwoFactorStatus> {
  // requires-feature: twoFactorAuth
  const response = await api.get<TwoFactorStatus>('/auth/2fa')
  return response.data
}

// Step 1: a new secret for the authenticator app. Nothing is protected until
// enableTwoFactor() confirms a code from it.
export async function startTwoFactorSetup(currentPassword: string): Promise<TwoFactorSetup> {
  // requires-feature: twoFactorAuth
  const response = await api.post<TwoFactorSetup>('/auth/2fa/setup', { currentPassword })
  return response.data
}

// Step 2: answers the recovery codes, which the server never shows again.
export async function enableTwoFactor(code: string): Promise<string[]> {
  // requires-feature: twoFactorAuth
  const response = await api.post<{ recoveryCodes: string[] }>('/auth/2fa/enable', { code })
  return response.data.recoveryCodes
}

// `code`: a code from the app or a recovery code.
export async function disableTwoFactor(currentPassword: string, code: string): Promise<void> {
  // requires-feature: twoFactorAuth
  await api.post('/auth/2fa/disable', { currentPassword, code })
}

export async function regenerateRecoveryCodes(currentPassword: string, code: string): Promise<string[]> {
  // requires-feature: twoFactorAuth
  const response = await api.post<{ recoveryCodes: string[] }>('/auth/2fa/recovery-codes', { currentPassword, code })
  return response.data.recoveryCodes
}
