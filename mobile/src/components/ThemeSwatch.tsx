import React from 'react'
import { View, StyleSheet, Appearance } from 'react-native'

import { DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { getThemeTokens } from '@/themes'

// A generic mock drawn from a theme's own tokens (bevel edges, or translucent
// glass over two halves, since expo-linear-gradient isn't a dependency). The
// theme store uses it for any style it has no dedicated drawing for.
function previewColors(id: string) {
  const theme = getThemeTokens(id)
  const dark = Appearance.getColorScheme() === 'dark' ? theme?.dark : null
  return { ...DEFAULT_COLORS, ...theme?.colors, ...dark }
}

function previewRadius(id: string, key: 'card' | 's' | 'xsm' | 'pill', fallback: number): number {
  const r = getThemeTokens(id)?.radii as Record<string, number> | undefined
  return r && typeof r[key] === 'number' ? r[key] : fallback
}

export function Swatch({ id }: { id: string }) {
  const preview = previewColors(id)
  const style = getThemeTokens(id)?.style ?? 'flat'
  const outer = previewRadius(id, 's', radii.s)
  const inner = previewRadius(id, 'card', radii.xsm) > 0 ? radii.xsm : 0
  const pill = previewRadius(id, 'pill', radii.pill)
  const bevel = style === 'bevel'
  const glass = style === 'glass'
  const edge = bevel
    ? {
        borderWidth: 2,
        borderTopColor: preview.bevelLight,
        borderLeftColor: preview.bevelLight,
        borderBottomColor: preview.bevelDark,
        borderRightColor: preview.bevelDark,
      }
    : glass
      ? { borderWidth: 1, borderColor: preview.glassBorder }
      : null
  return (
    <View
      testID={`theme-swatch-${id}`}
      style={[styles.swatch, { backgroundColor: preview.bg, borderColor: preview.border, borderRadius: outer }]}
    >
      {glass && (
        <View style={[StyleSheet.absoluteFill, { borderRadius: outer, overflow: 'hidden', flexDirection: 'row' }]}>
          <View style={{ flex: 1, backgroundColor: preview.glassFrom }} />
          <View style={{ flex: 1, backgroundColor: preview.glassTo }} />
        </View>
      )}
      <View
        testID={`theme-swatch-card-${id}`}
        style={[styles.swatchCard, { backgroundColor: preview.surface, borderRadius: inner }, edge]}
      >
        <View style={[styles.swatchPill, { backgroundColor: preview.primary, borderRadius: Math.min(pill, 4) }]} />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  swatch: { flex: 1, borderWidth: 1, padding: 10, justifyContent: 'center' },
  swatchCard: { padding: 8, alignItems: 'flex-start' },
  swatchPill: { width: 32, height: 10 },
})
