import React from 'react'
import { View, StyleSheet, type ViewStyle } from 'react-native'
import { DEFAULT_UI_THEME } from '@famlin/api-client'

import { Swatch } from '@/components/ThemeSwatch'

// The miniature a theme store card shows (design "ThemeThumb"), drawn with
// plain Views (expo-linear-gradient isn't a dependency, so gradients are two
// tones). The colours are literals on purpose: a thumbnail depicts *another*
// theme, so it must not follow the active one. A style this build has no
// drawing for falls back to the generic token swatch.
export type ThumbKind = 'famlin' | 'social' | 'glass' | 'classic95' | 'glossy' | 'generic'

export function thumbKind(id: string, style: string | undefined, community = false): ThumbKind {
  if (id === DEFAULT_UI_THEME) return 'famlin'
  // An installed theme has no hand-drawn miniature: the generic token swatch.
  if (community) return 'generic'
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

export function ThemeThumb({
  id,
  style,
  height = 96,
  label,
  community = false,
}: {
  id: string
  style?: string
  height?: number
  label: string
  community?: boolean
}) {
  const kind = thumbKind(id, style, community)
  return (
    <View
      testID={`theme-thumb-${id}`}
      accessible
      accessibilityRole="image"
      accessibilityLabel={label}
      style={[styles.root, { height }]}
    >
      {kind === 'famlin' && <Famlin />}
      {kind === 'social' && <Social />}
      {kind === 'glass' && <Glass />}
      {kind === 'glossy' && <Glossy />}
      {kind === 'classic95' && <Win95 />}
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

function Social() {
  const tiles = ['#5aa8ae', '#a8683f', '#f09a1c', '#3d9bf0']
  return (
    <View style={[fill, { backgroundColor: '#f0f2f5' }]}>
      <View style={styles.socialBar}>
        <View style={styles.socialLogo} />
        <View style={styles.socialSearch} />
      </View>
      <View style={styles.socialBody}>
        <View style={styles.socialStories}>
          {tiles.map((c) => (
            <View key={c} style={[styles.socialTile, { backgroundColor: c }]} />
          ))}
        </View>
        <View style={styles.socialPost}>
          <View style={styles.socialPostTitle} />
        </View>
      </View>
    </View>
  )
}

function Glass() {
  const glass: ViewStyle = {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.55)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.8)',
  }
  return (
    <View style={fill}>
      <View style={{ flex: 5, backgroundColor: '#2f6fe0' }} />
      <View style={{ flex: 3, backgroundColor: '#ff9e6b' }} />
      <View style={{ flex: 2, backgroundColor: '#5a3d82' }} />
      <View style={[glass, { left: '10%', right: '10%', top: '12%', height: '42%', borderRadius: 14 }]} />
      <View style={[glass, { left: '14%', right: '26%', bottom: '10%', height: '18%', borderRadius: 100 }]} />
      <View style={[glass, { right: '10%', bottom: '10%', height: '18%', aspectRatio: 1, borderRadius: 100 }]} />
    </View>
  )
}

function Glossy() {
  return (
    <View style={[fill, { backgroundColor: '#c5ccd4' }]}>
      <View style={styles.glossyNav} />
      <View style={styles.glossyBody}>
        <View style={styles.glossyList}>
          <View style={[styles.glossyRow, styles.glossyRowOn]} />
          <View style={styles.glossyRow} />
          <View style={[styles.glossyRow, { borderBottomWidth: 0 }]} />
        </View>
      </View>
      <View style={styles.glossyTabs} />
    </View>
  )
}

function Win95() {
  const raised: ViewStyle = {
    backgroundColor: '#c0c0c0',
    borderWidth: 1,
    borderTopColor: '#ffffff',
    borderLeftColor: '#ffffff',
    borderBottomColor: '#0a0a0a',
    borderRightColor: '#0a0a0a',
  }
  return (
    <View style={[fill, { backgroundColor: '#008080' }]}>
      <View style={[raised, styles.winMain]}>
        <View style={styles.winTitle} />
        <View style={styles.winWell} />
      </View>
      <View style={[raised, styles.winAside]}>
        <View style={{ height: '18%', backgroundColor: '#808080' }} />
      </View>
      <View style={styles.winTask}>
        <View style={[raised, { width: '16%', height: '70%' }]} />
        <View
          style={{
            width: '26%',
            height: '70%',
            backgroundColor: '#dfdfdf',
            borderWidth: 1,
            borderTopColor: '#0a0a0a',
            borderLeftColor: '#0a0a0a',
            borderBottomColor: '#ffffff',
            borderRightColor: '#ffffff',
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
