import React, { useEffect, useState } from 'react'
import { View } from 'react-native'
import * as SplashScreen from 'expo-splash-screen'
import { loadCachedBranding } from './index'
import { loadCachedTheme } from '@/themes'
import { getServerUrl } from '@/utils/storage'
import { isAppReady, onAppReady } from '@/utils/splashReady'
import AnimatedSplash from '@/components/AnimatedSplash'

// Keep the native splash up until AnimatedSplash has drawn its identical
// first frame, then let it hand over (AnimatedSplash calls hideAsync()).
SplashScreen.preventAutoHideAsync().catch(() => {})
SplashScreen.setOptions({ fade: true, duration: 150 })

// The registered root component (see index.js). Registration has to be
// synchronous, but the app itself must not be evaluated until the cached
// brand is applied to `colors`: ES imports are hoisted, so a static
// `import App` here would run every screen's StyleSheet.create() with the
// default palette first. Hence the require() after the await. Meanwhile, and
// until App is past its own loading gate (markAppReady), the animated splash
// covers everything — it captured the default palette, matching the native
// splash it takes over from.
export default function BrandedRoot() {
  const [App, setApp] = useState<React.ComponentType | null>(null)
  const [ready, setReady] = useState(isAppReady())
  const [splashDone, setSplashDone] = useState(false)

  useEffect(() => {
    // The theme first: a brand layers on top of it (neutrals stay the theme's).
    getServerUrl()
      .then((url) => loadCachedTheme(url))
      .catch(() => {})
      .then(() => loadCachedBranding())
      .finally(() => {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        setApp(() => require('../../App').default)
      })
  }, [])

  useEffect(() => onAppReady(() => setReady(true)), [])

  return (
    <View style={{ flex: 1 }}>
      {App ? <App /> : null}
      {!splashDone && <AnimatedSplash ready={ready} onFinish={() => setSplashDone(true)} />}
    </View>
  )
}
