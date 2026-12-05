import React, { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'

import { colors } from '../../constants/colors'
import { uiStyle } from '../../constants/uiStyle'
import { GlassBackdrop, radiusOf } from './GlassBackdrop'

export interface SurfaceProps extends ViewProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'card' | 'section' | 'sheet'
}

// Drawn on top of the caller's own style per `uiStyle.current`; 'flat' adds
// nothing. Bevel = raised 2px edge, glass = blur + translucent fill + 1px edge.
export function chromeStyle(kind: 'raised' | 'glass') {
  return kind === 'raised'
    ? ({
        borderWidth: 2,
        borderTopColor: colors.bevelLight,
        borderLeftColor: colors.bevelLight,
        borderBottomColor: colors.bevelDark,
        borderRightColor: colors.bevelDark,
      } as const)
    : ({ borderWidth: 1, borderColor: colors.glassBorder } as const)
}

// A `View` drop-in.
export const Surface = forwardRef<React.ComponentRef<typeof View>, SurfaceProps>(function Surface(
  { variant: _variant, style, children, ...props },
  ref
) {
  const current = uiStyle.current
  if (current === 'bevel') {
    return (
      <View ref={ref} {...props} style={[style, chromeStyle('raised')]}>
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
