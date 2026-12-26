import React, { useEffect, useState } from 'react'
import { StatusBar } from 'expo-status-bar'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { SafeAreaProvider } from 'react-native-safe-area-context'
import { NavigationContainer } from '@react-navigation/native'
import { navigationRef } from '@/navigation/navigationRef'
import { createNativeStackNavigator } from '@react-navigation/native-stack'
import { QueryClientProvider } from '@tanstack/react-query'
import axios from 'axios'
import {
  useFonts,
  Nunito_400Regular,
  Nunito_600SemiBold,
  Nunito_700Bold,
  Nunito_800ExtraBold,
  Nunito_900Black,
} from '@expo-google-fonts/nunito'
import * as ScreenOrientation from 'expo-screen-orientation'
import * as Linking from 'expo-linking'

import i18n from '@/i18n'
import { useAuthStore } from '@/stores/authStore'
import { LoginScreen } from '@/screens/LoginScreen'
import { InviteScreen } from '@/screens/InviteScreen'
import { colors } from '@/constants/colors'
import { ActivityIndicator, View, AppState, Alert, Platform, TurboModuleRegistry } from 'react-native'
import { setUnauthorizedHandler, setStorageAdapter, setLanguageResolver } from '@/api/client'
import { fetchMe } from '@/api/auth'
import { usePushNotifications } from '@/hooks/usePushNotifications'
import { useReceiveShareIntents, useOpenComposerForShares } from '@/hooks/useIncomingShares'
import { getCachedUser, getServerUrl, mobileStorageAdapter } from '@/utils/storage'
import { ensureFreshMediaToken } from '@/api/uploads'
import { areScreensLoaded, prepareBrandingForMainScreens } from '@/branding'
import { parseConnectQr, isSameServer } from '@/utils/connectQr'
import { usePendingConnectStore } from '@/stores/pendingConnectStore'
import { useTranslation } from 'react-i18next'
import { getThemeScheme } from '@/themes'
import { markAppReady } from '@/utils/splashReady'
import { queryClient } from '@/utils/queryClient'
import { readStoredSession } from '@/utils/storedSession'
import { cleanUpOldUploads } from '@/api/backgroundUpload'
import { startOfflineCache } from '@/utils/offlineCache'
import { useOutboxDrain } from '@/hooks/useOutboxDrain'
import type { User } from '@/types'

const Stack = createNativeStackNavigator()

// On Android, GestureHandlerRootView reads `globalThis._RNGH_MODULE_ID`, which
// gesture-handler's native module only sets when it is first loaded. With
// inline requires (metro.config.js) nothing loads it before the first render,
// and the root view then crashes the app at launch (issue #674). Load it here.
if (Platform.OS === 'android') TurboModuleRegistry.get('RNGestureHandlerModule')

// Must run before any @famlin/api-client call that touches storage
// (readStoredSession below, or any request through the shared axios
// client) — those all read/write via the registered adapter.
setStorageAdapter(mobileStorageAdapter)
// Backend error messages follow the app's UI language (stored choice or
// device language, see initI18nLanguage) — React Native's HTTP stack sends
// no Accept-Language of its own.
setLanguageResolver(() => i18n.language)

// Parses `famlin://invite/<token>?server=<url>` (from the /invite/:token web
// landing page's "Open in the app" button). Returns null for any other URL.
function parseInviteUrl(url: string): { token: string; server?: string } | null {
  try {
    const { hostname, path, queryParams } = Linking.parse(url)
    const server = typeof queryParams?.server === 'string' ? queryParams.server : undefined
    const rawToken = hostname === 'invite' ? path : path?.startsWith('invite/') ? path.slice('invite/'.length) : null
    const token = rawToken?.replace(/^\//, '')
    return token ? { token, server } : null
  } catch {
    return null
  }
}

function AppContent() {
  const { t } = useTranslation()
  const {
    user,
    setAuth,
    restoreOffline,
    offline,
    clearSession,
    isLoading,
    loadToken,
    logout,
    serverUrl: signedInServer,
  } = useAuthStore()
  const pendingConnectServer = usePendingConnectStore((state) => state.server)
  const [initializing, setInitializing] = useState(true)
  const [pendingInvite, setPendingInvite] = useState<{ token: string; server?: string } | null>(null)
  // Per-family branding (issue #164): the authenticated screens are only
  // required once the brand for this server is applied (or known to be
  // cached) — see src/branding/.
  const [brandReady, setBrandReady] = useState(areScreensLoaded())

  useEffect(() => {
    if (!user || brandReady) return
    let cancelled = false
    getServerUrl()
      .then((url) => (url ? prepareBrandingForMainScreens(url) : undefined))
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setBrandReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [user, brandReady])

  // Shows the cached feed while offline and keeps it current (see
  // utils/offlineCache.ts); per account, so switching accounts never shows
  // the previous one's posts.
  useEffect(() => {
    if (user && signedInServer) startOfflineCache(queryClient, { serverUrl: signedInServer, userId: user.id })
  }, [user?.id, signedInServer])

  // A session restored offline confirms itself with the server as soon as it
  // can: on returning to the foreground and every 30 seconds. A rejected
  // token ends it through the unauthorized handler like any other 401.
  useEffect(() => {
    if (!offline) return
    let cancelled = false
    const confirm = async () => {
      const token = useAuthStore.getState().token
      if (!token || cancelled) return
      try {
        const me = await fetchMe()
        if (!cancelled) await setAuth(me, token, (await getServerUrl()) || '')
      } catch {
        // Still offline; try again later.
      }
    }
    const interval = setInterval(confirm, 30_000)
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') confirm()
    })
    return () => {
      cancelled = true
      clearInterval(interval)
      subscription.remove()
    }
  }, [offline, setAuth])

  useEffect(() => {
    setUnauthorizedHandler(() => {
      clearSession()
    })
  }, [clearSession])

  let [fontsLoaded] = useFonts({
    Nunito_400Regular,
    Nunito_600SemiBold,
    Nunito_700Bold,
    Nunito_800ExtraBold,
    Nunito_900Black,
  })

  usePushNotifications()
  // Posts written offline go out once there's a connection.
  useOutboxDrain(user && signedInServer ? { serverUrl: signedInServer, userId: user.id } : null)
  // Photos/videos shared in from the OS share sheet (issue #199): queued right
  // away, whatever the auth state, then handed to the composer once signed in.
  useReceiveShareIntents()
  useOpenComposerForShares(!!user && brandReady)

  useEffect(() => {
    // The rest of the app is built for portrait only; the fullscreen media
    // viewer is the one screen that opts into free rotation on its own.
    ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP)
  }, [])

  useEffect(() => {
    // The media token (7d TTL) can go stale or fail to refresh while the app
    // was backgrounded, and RN <Image>/<Video> requests bypass axios's 401
    // handling — re-check it whenever the app comes back to the foreground.
    if (!user) return
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        ensureFreshMediaToken()
      }
    })
    return () => subscription.remove()
  }, [user?.id])

  useEffect(() => {
    function handleUrl(url: string) {
      const invite = parseInviteUrl(url)
      if (invite) {
        setPendingInvite(invite)
        return
      }
      // `famlin://connect?server=...` from the server's /connect page (the
      // "Connect the mobile app" QR code, issue #345).
      if (/^famlin:\/\/connect/i.test(url)) {
        const server = parseConnectQr(url)
        if (server) usePendingConnectStore.getState().setServer(server)
      }
    }
    Linking.getInitialURL().then((url) => {
      if (url) handleUrl(url)
    })
    const subscription = Linking.addEventListener('url', ({ url }) => handleUrl(url))
    return () => subscription.remove()
  }, [])

  useEffect(() => {
    async function bootstrap() {
      try {
        const token = await readStoredSession(loadToken)
        if (token) {
          const me = await fetchMe()
          const serverUrl = (await getServerUrl()) || ''
          await setAuth(me, token, serverUrl)
        }
      } catch (err) {
        // Only an actual auth rejection (expired/revoked token) should end
        // the session. A network/timeout/5xx error here means we simply
        // couldn't reach the server on this launch — wipe neither the token
        // nor the remembered server URL, or the user would be forced to
        // re-enter the server address once connectivity comes back.
        if (axios.isAxiosError(err) && (err.response?.status === 401 || err.response?.status === 403)) {
          await clearSession()
        } else {
          // No connection (or the server is down): open on the cached feed
          // with the last known profile rather than the login screen, if
          // this device was signed in to this server before.
          const token = useAuthStore.getState().token
          const serverUrl = await getServerUrl()
          const cached = await getCachedUser<User>()
          if (token && serverUrl && cached && cached.serverUrl === serverUrl) {
            restoreOffline(cached.user, token, serverUrl)
          }
        }
      } finally {
        // Also when the stored session can't be read at all: the login
        // screen, never an endless splash.
        useAuthStore.setState({ isLoading: false })
        setInitializing(false)
      }
    }
    cleanUpOldUploads()
    bootstrap()
  }, [])

  // A connect link while signed in. Signed out, LoginScreen picks it up and
  // prefills the server. The same server is a no-op; a different one is never
  // switched to silently — like an invite naming another server, the existing
  // session is not handed over, and signing in there requires signing out here.
  useEffect(() => {
    if (!pendingConnectServer || initializing || !user) return
    usePendingConnectStore.getState().clear()
    if (isSameServer(pendingConnectServer, signedInServer)) return
    Alert.alert(
      t('connect.differentServerTitle'),
      t('connect.differentServerMessage', { server: pendingConnectServer.replace(/^https?:\/\//i, '') }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        {
          text: t('connect.signOutAndConnect'),
          style: 'destructive',
          onPress: () => {
            logout().then(() => usePendingConnectStore.getState().setServer(pendingConnectServer))
          },
        },
      ]
    )
  }, [pendingConnectServer, initializing, user, signedInServer])

  const loading = !fontsLoaded || initializing || isLoading || (user && !brandReady)
  // Lets the animated splash (BrandedRoot) cover this loading gate and fade
  // out onto the first real screen instead of onto the spinner below.
  useEffect(() => {
    if (!loading) markAppReady()
  }, [loading])

  if (loading) {
    return (
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    )
  }

  // A pending invite link takes over the whole screen regardless of auth
  // state — it may log the user in (or register them) itself, at which
  // point `onDone` clears it and the normal Login/Main flow below takes over.
  if (pendingInvite) {
    return (
      <InviteScreen token={pendingInvite.token} server={pendingInvite.server} onDone={() => setPendingInvite(null)} />
    )
  }

  return (
    <NavigationContainer ref={navigationRef}>
      <StatusBar style={getThemeScheme() === 'dark' ? 'light' : 'dark'} />
      <Stack.Navigator
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        {!user ? (
          <Stack.Screen name="Login" component={LoginScreen} />
        ) : (
          // Required lazily — see AuthenticatedScreens.tsx.
          // eslint-disable-next-line @typescript-eslint/no-require-imports
          (
            require('@/navigation/AuthenticatedScreens') as typeof import('@/navigation/AuthenticatedScreens')
          ).renderAuthenticatedScreens(Stack)
        )}
      </Stack.Navigator>
    </NavigationContainer>
  )
}

export default function App() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <AppContent />
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  )
}
