import React, { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'

import { colors } from '../../constants/colors'
import { uiStyle } from '../../constants/uiStyle'
import { GlassBackdrop, radiusOf } from './GlassBackdrop'
import { BevelInner, bevelOuterStyle, type BevelKind } from './bevel'

export interface SurfaceProps extends ViewProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'card' | 'section' | 'sheet'
  /** Bevel only: 'sunken' draws an inset well (default 'raised'). */
  bevel?: BevelKind
}

// Drawn on top of the caller's own style per `uiStyle.current`; 'flat' adds
// nothing. Bevel = the design's double 2px edge (raised or sunken), glass =
// blur + translucent fill + 1px edge (feed cards are solid white instead).
export function chromeStyle(kind: 'raised' | 'sunken' | 'glass') {
  return kind === 'glass' ? ({ borderWidth: 1, borderColor: colors.glassBorder } as const) : bevelOuterStyle(kind)
}

function sunkenFill() {
  return { backgroundColor: colors.bevelWell } as const
}

// A `View` drop-in.
export const Surface = forwardRef<React.ComponentRef<typeof View>, SurfaceProps>(function Surface(
  { variant, bevel = 'raised', style, children, ...props },
  ref
) {
  const current = uiStyle.current
  if (current === 'bevel') {
    return (
      <View ref={ref} {...props} style={[style, chromeStyle(bevel), bevel === 'sunken' && sunkenFill()]}>
        {children}
        <BevelInner kind={bevel} />
      </View>
    )
  }
  if (current === 'glossy') {
    // White grouped-list cards with a grey hairline; the radius is the
    // caller's own (from the theme's radii).
    return (
      <View ref={ref} {...props} style={[style, { borderWidth: 1, borderColor: colors.border }]}>
        {children}
      </View>
    )
  }
  if (current === 'glass' && variant === 'card') {
    return (
      <View ref={ref} {...props} style={[style, { backgroundColor: colors.glassCard }]}>
        {children}
      </View>
    )
  }
  if (current === 'glass') {
    return (
      <View ref={ref} {...props} style={[style, chromeStyle('glass')]}>
        <GlassBackdrop radius={radiusOf(style)} />
        {children}
      </View>
    )
  }
  return (
    <View ref={ref} {...props} style={style}>
      {children}
    </View>
  )
})
