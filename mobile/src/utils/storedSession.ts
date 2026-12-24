import { AppState, Platform } from 'react-native'
import { initApiBaseUrl } from '@/api/client'
import { initI18nLanguage } from '@/i18n'
import { getLanguage, getServerUrl, getToken, setLanguage, setServerUrl, setToken } from '@/utils/storage'

function appBecomesActive(): Promise<void> {
  return new Promise((resolve) => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return
      subscription.remove()
      resolve()
    })
  })
}

// Items saved by an older version can only be read while the phone is
// unlocked; writing them again makes them readable in the background too
// (see setItem in utils/storage.ts).
async function upgradeKeychainItems(): Promise<void> {
  if (Platform.OS !== 'ios') return
  for (const [read, write] of [
    [getToken, setToken],
    [getServerUrl, setServerUrl],
    [getLanguage, setLanguage],
  ] as const) {
    const value = await read()
    if (value) await write(value)
  }
}

/** Reads the stored language, server and session at launch. iOS can launch
 * the app in the background with the phone locked, when the keychain may
 * refuse: then this waits until the app is opened instead of giving up, which
 * would leave that same process stuck on the splash screen. */
export async function readStoredSession(loadToken: () => Promise<string | null>): Promise<string | null> {
  for (;;) {
    try {
      await initI18nLanguage()
      await initApiBaseUrl()
      const token = await loadToken()
      await upgradeKeychainItems().catch(() => {})
      return token
    } catch (err) {
      // Open and still unreadable: not a locked phone, so nothing to wait
      // for. The language alone is no reason to lose the session.
      if (AppState.currentState === 'active') {
        console.warn('Could not read all stored settings:', err)
        await initApiBaseUrl()
        return loadToken()
      }
      await appBecomesActive()
    }
  }
}
