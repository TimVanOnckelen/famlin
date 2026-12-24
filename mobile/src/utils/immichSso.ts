import { Platform } from 'react-native'
import * as Linking from 'expo-linking'
import * as WebBrowser from 'expo-web-browser'

export const IMMICH_SSO_RETURN_URL = 'famlin://immich-sso'

// Android can report the tab as dismissed just before the deep link arrives.
const ANDROID_LINK_GRACE_MS = 1000

/** Opens the identity provider and resolves with the query it came back with,
 * or null when the member closed the browser. The query holds a one-time code:
 * hand it to the server and don't keep or log it. */
export async function openImmichSso(url: string): Promise<string | null> {
  let deliver: (returned: string) => void = () => {}
  const linked = new Promise<string>((resolve) => {
    deliver = resolve
  })
  const subscription = Linking.addEventListener('url', (event) => {
    if (event.url.startsWith(IMMICH_SSO_RETURN_URL)) deliver(event.url)
  })
  try {
    const session = WebBrowser.openAuthSessionAsync(url, IMMICH_SSO_RETURN_URL).then(async (result) => {
      if (result.type === 'success') return result.url
      if (Platform.OS !== 'android') return null
      return new Promise<null>((resolve) => setTimeout(() => resolve(null), ANDROID_LINK_GRACE_MS))
    })
    const returned = await Promise.race([linked, session])
    if (!returned) return null
    const start = returned.indexOf('?')
    return start < 0 ? '' : returned.slice(start + 1).split('#')[0]
  } finally {
    subscription.remove()
  }
}
