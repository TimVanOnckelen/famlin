import {
  browserSupportsWebAuthn,
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON,
} from '@simplewebauthn/browser'
import {
  finishPasskeyLogin,
  finishPasskeyLoginForHandoff,
  finishPasskeyRegistration,
  passkeyErrorCode,
  startPasskeyLogin,
  startPasskeyRegistration,
  type LoginResponse,
  type PasskeyList,
} from '@famlin/api-client'

// The browser half of passkeys: runs the WebAuthn ceremony between the
// server's options and its verification (the HTTP half is in api-client).

export const passkeysSupportedHere = () => browserSupportsWebAuthn()

export async function signInWithPasskey(): Promise<LoginResponse> {
  const { challengeId, options } = await startPasskeyLogin<PublicKeyCredentialRequestOptionsJSON>()
  return finishPasskeyLogin(challengeId, await startAuthentication({ optionsJSON: options }))
}

// For the mobile app's browser detour: answers the one-time code to hand back.
export async function signInWithPasskeyForHandoff(): Promise<string> {
  const { challengeId, options } = await startPasskeyLogin<PublicKeyCredentialRequestOptionsJSON>()
  return finishPasskeyLoginForHandoff(challengeId, await startAuthentication({ optionsJSON: options }))
}

export async function addPasskey(name: string, currentPassword?: string): Promise<PasskeyList> {
  const { challengeId, options } =
    await startPasskeyRegistration<PublicKeyCredentialCreationOptionsJSON>(currentPassword)
  return finishPasskeyRegistration(challengeId, await startRegistration({ optionsJSON: options }), name)
}

// The translation key for a failed ceremony, or null when the person simply
// closed the browser's passkey prompt (nothing to report).
export function passkeyFailureKey(error: unknown): string | null {
  const name = (error as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return null
  // The authenticator already holds a passkey for this account.
  if (name === 'InvalidStateError') return 'passkeys.alreadyOnDevice'
  const code = passkeyErrorCode(error)
  if (code === 'currentPasswordIncorrect') return 'twoFactor.wrongPassword'
  if (code === 'passkeyLimit') return 'passkeys.limit'
  if (code === 'passkeysDisabled') return 'passkeys.disabledNote'
  if (code === 'passkeyExists') return 'passkeys.alreadyOnDevice'
  return 'passkeys.failed'
}
