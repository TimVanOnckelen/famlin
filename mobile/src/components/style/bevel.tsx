import React from 'react'
import { StyleSheet, View, type ViewStyle } from 'react-native'

import { colors } from '../../constants/colors'

// Famlin 95's double bevel (the design's .raised/.sunken box-shadows): an
// outer 1px edge and an inner 1px edge, each lit from the top-left. React
// Native borders take one colour per side, so the element carries the 2px
// border in the outer colours and a pointer-transparent overlay repaints the
// inner pixel row in the inner colours — children's layout is untouched.
export type BevelKind = 'raised' | 'sunken'

export function bevelEdges(kind: BevelKind) {
  return kind === 'raised'
    ? {
        outer: { tl: colors.bevelLight, br: colors.bevelDark },
        inner: { tl: colors.bevelSoft, br: colors.bevelShadow },
      }
    : {
        outer: { tl: colors.bevelShadow, br: colors.bevelLight },
        inner: { tl: colors.bevelDark, br: colors.bevelSoft },
      }
}

/** The element's own 2px border in the outer colours. */
export function bevelOuterStyle(kind: BevelKind): ViewStyle {
  const { outer } = bevelEdges(kind)
  return {
    borderWidth: 2,
    borderTopColor: outer.tl,
    borderLeftColor: outer.tl,
    borderBottomColor: outer.br,
    borderRightColor: outer.br,
  }
}

/** Draws the inner edge on top of the parent's border; render as its last child. */
export function BevelInner({ kind }: { kind: BevelKind }) {
  const { inner } = bevelEdges(kind)
  return (
    <View
      pointerEvents="none"
      testID="bevel-inner"
      style={[
        styles.inner,
        {
          borderTopColor: inner.tl,
          borderLeftColor: inner.tl,
          borderBottomColor: inner.br,
          borderRightColor: inner.br,
        },
      ]}
    />
  )
}

const styles = StyleSheet.create({
  inner: {
    position: 'absolute',
    top: -1,
    left: -1,
    right: -1,
    bottom: -1,
    borderWidth: 1,
  },
})
