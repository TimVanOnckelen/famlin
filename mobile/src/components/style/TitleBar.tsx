import React from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { colors } from '../../constants/colors'

const BANDS = 32

function parseHex(hex: string): [number, number, number] {
  const m = /^#([0-9a-f]{6})$/i.exec(hex)
  if (!m) return [0, 0, 128]
  const n = parseInt(m[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

/** `BANDS` evenly interpolated colours from `from` to `to` (inclusive). */
export function gradientSteps(from: string, to: string, steps = BANDS): string[] {
  const a = parseHex(from)
  const b = parseHex(to)
  return Array.from({ length: steps }, (_, i) => {
    const t = steps === 1 ? 0 : i / (steps - 1)
    const [r, g, bl] = a.map((v, k) => Math.round(v + (b[k] - v) * t))
    return `rgb(${r}, ${g}, ${bl})`
  })
}

// Famlin 95's window title bar: a left-to-right gradient (the design's
// linear-gradient(90deg, titleColor, titleColor2)) drawn as vertical bands,
// since the app has no gradient dependency. Children sit on top.
export function TitleBar({
  style,
  children,
  testID,
}: {
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
  testID?: string
}) {
  const steps = gradientSteps(colors.titleBarFrom, colors.titleBarTo)
  return (
    <View testID={testID} style={[styles.bar, { backgroundColor: colors.titleBarFrom }, style]}>
      <View pointerEvents="none" style={styles.bands}>
        {steps.map((c, i) => (
          <View key={i} style={{ flex: 1, backgroundColor: c }} />
        ))}
      </View>
      {children}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: { flexDirection: 'row', alignItems: 'center', overflow: 'hidden' },
  bands: { ...StyleSheet.absoluteFill, flexDirection: 'row' },
})
