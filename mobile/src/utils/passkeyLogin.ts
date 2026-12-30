import * as WebBrowser from 'expo-web-browser'
import * as Linking from 'expo-linking'

import i18n from '@/i18n'
import { LoginResponse, exchangeOidcMobileHandoff } from '@/api/auth'

export class PasskeyCancelledError extends Error {}

const APP_CALLBACK_URI = 'famlin://passkey-callback'

// Signing in with a passkey from the app. A passkey belongs to the server's
// own web address, and this one app is shared by every Famlin server, so it
// can't claim that address the way a native passkey prompt would need. The
// ceremony therefore runs on the server's /mobile-passkey page in the system
// browser (which has the member's passkeys), and that page hands back a
// one-time code through the app's famlin:// link, redeemed here for the
// session, the same last hop as the server-mediated OIDC login.
//
// `origin` is where the server says passkeys work (GET /auth/passkeys/config);
// it can differ from the address typed at login, e.g. a LAN address.
export async function performPasskeyLogin(origin: string): Promise<LoginResponse> {
  const result = await WebBrowser.openAuthSessionAsync(`${origin}/mobile-passkey`, APP_CALLBACK_URI)
  if (result.type !== 'success' || !result.url) throw new PasskeyCancelledError()
  const handoff = Linking.parse(result.url).queryParams?.handoff
  if (typeof handoff !== 'string') throw new Error(i18n.t('login.passkeyFailed'))
  return exchangeOidcMobileHandoff(handoff)
}
