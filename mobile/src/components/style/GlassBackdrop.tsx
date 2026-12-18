import React from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'
import { requireOptionalNativeModule } from 'expo'

import { getThemeScheme } from '../../themes'

// Glass (issue #542): a native blur behind the element's content. expo-blur
// needs its native module, which an older dev/store build may lack (the module
// is added in a native build, not by an OTA update), so it is probed first and
// the element degrades to the plain translucent surface colour it already has.
type BlurViewType = React.ComponentType<{
  intensity?: number
  tint?: string
  style?: StyleProp<ViewStyle>
  pointerEvents?: 'none'
}>

let blurView: BlurViewType | null | undefined

export function getBlurView(): BlurViewType | null {
  if (blurView !== undefined) return blurView
  try {
    if (!requireOptionalNativeModule('ExpoBlur')) {
      blurView = null
    } else {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      blurView = (require('expo-blur') as { BlurView: BlurViewType }).BlurView
    }
  } catch {
    blurView = null
  }
  return blurView
}

/** Test hook: forget the cached probe. */
export function resetBlurProbe() {
  blurView = undefined
}

// Absolutely fills its parent, clipped to the parent's corner radius.
export function GlassBackdrop({ radius = 0 }: { radius?: number }) {
  const Blur = getBlurView()
  if (!Blur) return null
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
      {React.createElement(Blur, {
        intensity: 40,
        tint: getThemeScheme() === 'dark' ? 'dark' : 'light',
        style: StyleSheet.absoluteFill,
        pointerEvents: 'none',
      })}
    </View>
  )
}

export function radiusOf(style: StyleProp<ViewStyle>): number {
  const r = StyleSheet.flatten(style)?.borderRadius
  return typeof r === 'number' ? r : 0
}
