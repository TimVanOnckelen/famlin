import React, { forwardRef } from 'react'
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native'

import { colors } from '../../constants/colors'
import { gradientSteps } from './TitleBar'

const BANDS_PER_HALF = 8

export type GlossTone = 'bar' | 'tab'

// The four colour stops of a glossy bar: the top half fades from [0] to [1],
// the bottom half from [2] to [3] (the design's `linear-gradient(a 0%, b 50%,
// c 50%, d 100%)`, whose hard step at the middle is the "gloss").
export function glossStops(tone: GlossTone): [string, string, string, string] {
  return tone === 'tab'
    ? [colors.glossTabTop, colors.glossTabMid, colors.glossTabMid2, colors.glossTabBottom]
    : [colors.glossBarTop, colors.glossBarMid, colors.glossBarMid2, colors.glossBarBottom]
}

export interface GlossBarProps {
  tone?: GlossTone
  style?: StyleProp<ViewStyle>
  children?: React.ReactNode
  testID?: string
}

// Glossy '07's bars (navigation header, black tab bar) drawn as horizontal
// bands, since the app has no gradient dependency (same approach as
// TitleBar's vertical bands). Children sit on top; the caller sets layout.
export const GlossBar = forwardRef<React.ComponentRef<typeof View>, GlossBarProps>(function GlossBar(
  { tone = 'bar', style, children, testID },
  ref
) {
  const [a, b, c, d] = glossStops(tone)
  const bands = [...gradientSteps(a, b, BANDS_PER_HALF), ...gradientSteps(c, d, BANDS_PER_HALF)]
  return (
    <View ref={ref} testID={testID} style={[styles.bar, { backgroundColor: b }, style]}>
      <View pointerEvents="none" style={styles.bands}>
        {bands.map((band, i) => (
          <View key={i} style={{ flex: 1, backgroundColor: band }} />
        ))}
      </View>
      {children}
    </View>
  )
})

const styles = StyleSheet.create({
  bar: { overflow: 'hidden' },
  bands: { ...StyleSheet.absoluteFill, flexDirection: 'column' },
})
