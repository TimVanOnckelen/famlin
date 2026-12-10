import React from 'react'
import { View, StyleSheet, type ViewStyle } from 'react-native'
import { DEFAULT_UI_THEME } from '@famlin/api-client'

import { Swatch } from '@/components/ThemeSwatch'
import { DEFAULT_COLORS } from '@/constants/colors'
import { getThemeTokens } from '@/themes'

// The miniature a theme store card shows (design "ThemeThumb"), drawn with
// plain Views (expo-linear-gradient isn't a dependency, so gradients are two
// tones). One drawing per built-in *style*, coloured from the theme's own
// tokens (never the active theme's, which a thumbnail must not follow);
// `famlin` keeps its hand-coloured mock. A style this build has no drawing
// for falls back to the generic token swatch.
export type ThumbKind = 'famlin' | 'social' | 'glass' | 'classic95' | 'glossy' | 'generic'

export function thumbKind(id: string, style: string | undefined): ThumbKind {
  if (id === DEFAULT_UI_THEME) return 'famlin'
  switch (style) {
    case 'social':
    case 'glass':
    case 'glossy':
      return style
    case 'bevel':
      return 'classic95'
    default:
      return 'generic'
  }
}

const fill = StyleSheet.absoluteFill

// The colours a miniature uses: the theme's tokens over the stock palette.
interface Palette {
  bg: string
  surface: string
  border: string
  primary: string
  primaryDark: string
  primaryLight: string
  glassFrom: string
  glassTo: string
  glassBorder: string
  bevelLight: string
  bevelShadow: string
  bevelDark: string
}

function paletteFor(id: string): Palette {
  const tokens = getThemeTokens(id)
  const c = { ...DEFAULT_COLORS, ...tokens?.colors } as Record<string, string>
  return {
    bg: c.bg,
    surface: c.surface,
    border: c.border,
    primary: c.primary,
    primaryDark: c.primaryDark,
    primaryLight: c.primaryLight,
    glassFrom: c.glassFrom ?? c.loginBgFrom ?? c.bg,
    glassTo: c.glassTo ?? c.loginBgTo ?? c.bg,
    glassBorder: c.glassBorder ?? 'rgba(255,255,255,0.8)',
    bevelLight: c.bevelLight ?? '#ffffff',
    bevelShadow: c.bevelShadow ?? '#808080',
    bevelDark: c.bevelDark ?? '#404040',
  }
}

export function ThemeThumb({
  id,
  style,
  height = 96,
  label,
}: {
  id: string
  style?: string
  height?: number
  label: string
}) {
  const kind = thumbKind(id, style)
  const p = paletteFor(id)
  return (
    <View
      testID={`theme-thumb-${id}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.root, { height }]}
    >
      {kind === 'famlin' && <Famlin />}
      {kind === 'social' && <Social p={p} />}
      {kind === 'glass' && <Glass p={p} />}
      {kind === 'glossy' && <Glossy p={p} />}
      {kind === 'classic95' && <Win95 p={p} />}
      {kind === 'generic' && <Swatch id={id} />}
    </View>
  )
}

function Famlin() {
  return (
    <View style={[fill, styles.famlin]}>
      <View style={styles.famlinSide}>
        <View style={[styles.famlinItem, { backgroundColor: '#006e94' }]} />
        <View style={[styles.famlinItem, { backgroundColor: '#daf3fe' }]} />
        <View style={[styles.famlinItem, { backgroundColor: '#e8eef0' }]} />
      </View>
      <View style={styles.famlinMain}>
        <View style={styles.famlinPost}>
          <View style={styles.famlinTitle} />
          <View style={styles.famlinPhoto} />
        </View>
        <View style={styles.famlinNote} />
      </View>
    </View>
  )
}

function Social({ p }: { p: Palette }) {
  const tiles = [p.primaryLight, p.primary, p.primaryDark, p.border]
  return (
    <View style={[fill, { backgroundColor: p.bg }]}>
      <View style={[styles.socialBar, { backgroundColor: p.surface }]}>
        <View style={[styles.socialLogo, { backgroundColor: p.primary }]} />
        <View style={[styles.socialSearch, { backgroundColor: p.bg }]} />
      </View>
      <View style={styles.socialBody}>
        <View style={styles.socialStories}>
          {tiles.map((c) => (
            <View key={c} style={[styles.socialTile, { backgroundColor: c }]} />
          ))}
        </View>
        <View style={[styles.socialPost, { backgroundColor: p.surface }]}>
          <View style={[styles.socialPostTitle, { backgroundColor: p.primary }]} />
        </View>
      </View>
    </View>
  )
}

function Glass({ p }: { p: Palette }) {
  const glass: ViewStyle = {
    position: 'absolute',
    backgroundColor: p.surface,
    borderWidth: 1,
    borderColor: p.glassBorder,
  }
  return (
    <View style={fill}>
      <View style={{ flex: 5, backgroundColor: p.glassFrom }} />
      <View style={{ flex: 3, backgroundColor: p.glassFrom }} />
      <View style={{ flex: 2, backgroundColor: p.glassTo }} />
      <View style={[glass, { left: '10%', right: '10%', top: '12%', height: '42%', borderRadius: 14 }]} />
      <View style={[glass, { left: '14%', right: '26%', bottom: '10%', height: '18%', borderRadius: 100 }]} />
      <View
        style={[
          glass,
          { right: '10%', bottom: '10%', height: '18%', aspectRatio: 1, borderRadius: 100, backgroundColor: p.primary },
        ]}
      />
    </View>
  )
}

function Glossy({ p }: { p: Palette }) {
  return (
    <View style={[fill, { backgroundColor: p.bg }]}>
      <View style={[styles.glossyNav, { backgroundColor: p.primaryLight, borderBottomColor: p.primaryDark }]} />
      <View style={styles.glossyBody}>
        <View style={[styles.glossyList, { borderColor: p.border, backgroundColor: p.surface }]}>
          <View style={[styles.glossyRow, styles.glossyRowOn, { backgroundColor: p.primary }]} />
          <View style={styles.glossyRow} />
          <View style={[styles.glossyRow, { borderBottomWidth: 0 }]} />
        </View>
      </View>
      <View style={styles.glossyTabs} />
    </View>
  )
}

function Win95({ p }: { p: Palette }) {
  const raised: ViewStyle = {
    backgroundColor: p.surface,
    borderWidth: 1,
    borderTopColor: p.bevelLight,
    borderLeftColor: p.bevelLight,
    borderBottomColor: p.bevelDark,
    borderRightColor: p.bevelDark,
  }
  return (
    <View style={[fill, { backgroundColor: p.bg }]}>
      <View style={[raised, styles.winMain]}>
        <View style={[styles.winTitle, { backgroundColor: p.primary }]} />
        <View style={styles.winWell} />
      </View>
      <View style={[raised, styles.winAside]}>
        <View style={{ height: '18%', backgroundColor: p.bevelShadow }} />
      </View>
      <View style={[styles.winTask, { backgroundColor: p.surface, borderTopColor: p.bevelLight }]}>
        <View style={[raised, { width: '16%', height: '70%' }]} />
        <View
          style={{
            width: '26%',
            height: '70%',
            backgroundColor: p.bg,
            borderWidth: 1,
            borderTopColor: p.bevelDark,
            borderLeftColor: p.bevelDark,
            borderBottomColor: p.bevelLight,
            borderRightColor: p.bevelLight,
          }}
        />
      </View>
    </View>
  )
}

const styles = StyleSheet.create({
  root: { width: '100%', overflow: 'hidden', borderRadius: 12 },
  famlin: { backgroundColor: '#edf7fb', flexDirection: 'row', padding: 8, gap: 8 },
  famlinSide: { width: '22%', backgroundColor: '#fff', borderRadius: 8, padding: 5, gap: 6 },
  famlinItem: { height: 7, borderRadius: 4 },
  famlinMain: { flex: 1, gap: 6 },
  famlinPost: { flex: 3, backgroundColor: '#fff', borderRadius: 10, padding: 6, gap: 6 },
  famlinTitle: { width: '45%', height: 6, borderRadius: 4, backgroundColor: '#233036' },
  famlinPhoto: { flex: 1, borderRadius: 6, backgroundColor: '#1a7a90' },
  famlinNote: { flex: 1, borderRadius: 10, backgroundColor: '#fff3dd' },
  socialBar: {
    height: '14%',
    minHeight: 12,
    backgroundColor: '#fff',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
  },
  socialLogo: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#1a6fe8' },
  socialSearch: { width: '22%', height: 6, borderRadius: 100, backgroundColor: '#f0f2f5' },
  socialBody: { flex: 1, paddingVertical: 6, paddingHorizontal: '22%', gap: 5 },
  socialStories: { flexDirection: 'row', gap: 4, flex: 1 },
  socialTile: { flex: 1, borderRadius: 4 },
  socialPost: { flex: 1, backgroundColor: '#fff', borderRadius: 4, padding: 4 },
  socialPostTitle: { width: '40%', height: 5, borderRadius: 3, backgroundColor: '#1a6fe8' },
  glossyNav: { height: '17%', backgroundColor: '#889bb3', borderBottomWidth: 1, borderBottomColor: '#2d3642' },
  glossyBody: { flex: 1, paddingVertical: 6, paddingHorizontal: '8%' },
  glossyList: {
    flex: 1,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#a9abae',
    backgroundColor: '#fff',
    overflow: 'hidden',
  },
  glossyRow: { flex: 1, borderBottomWidth: 1, borderBottomColor: '#e0e0e0' },
  glossyRowOn: { backgroundColor: '#058cf5' },
  glossyTabs: { height: '17%', backgroundColor: '#161616' },
  winMain: { position: 'absolute', left: '12%', top: '10%', width: '62%', height: '64%', padding: 2, gap: 2 },
  winTitle: { height: '14%', minHeight: 4, backgroundColor: '#000080' },
  winWell: { flex: 1, backgroundColor: '#fff' },
  winAside: { position: 'absolute', left: '60%', top: '28%', width: '32%', height: '40%', padding: 2 },
  winTask: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: '14%',
    backgroundColor: '#c0c0c0',
    borderTopWidth: 1,
    borderTopColor: '#ffffff',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: '2%',
    gap: 6,
  },
})
