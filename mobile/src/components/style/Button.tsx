import React, { forwardRef, useState } from 'react'
import {
  StyleSheet,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
  type TouchableOpacityProps,
} from 'react-native'

import { colors } from '../../constants/colors'
import { uiStyle } from '../../constants/uiStyle'
import { BevelInner, bevelOuterStyle } from './bevel'

export interface ButtonProps extends TouchableOpacityProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'primary' | 'secondary' | 'ghost'
  /** Bevel only: draw the pressed-in (design's `.on`) state, like a toggled taskbar button. */
  active?: boolean
}

// A `TouchableOpacity` drop-in (keeps its opacity feedback). Glossy: a sheen over the top half. Bevel: a raised
// 2px edge that inverts (sunken) while pressed. Glass: a 1px glass edge.
export const Button = forwardRef<React.ComponentRef<typeof TouchableOpacity>, ButtonProps>(function Button(
  { variant: _variant, active = false, style, children, onPressIn, onPressOut, ...props },
  ref
) {
  const [pressed, setPressed] = useState(false)
  const current = uiStyle.current

  if (current === 'bevel') {
    const kind = pressed || active ? 'sunken' : 'raised'
    return (
      <TouchableOpacity
        ref={ref}
        {...props}
        onPressIn={(e: GestureResponderEvent) => {
          setPressed(true)
          onPressIn?.(e)
        }}
        onPressOut={(e: GestureResponderEvent) => {
          setPressed(false)
          onPressOut?.(e)
        }}
        style={[style, bevelOuterStyle(kind)]}
      >
        {children}
        <BevelInner kind={kind} />
      </TouchableOpacity>
    )
  }
  if (current === 'glossy') {
    // Shiny button: a darker edge and a white sheen over the top half (the
    // design's hard-stopped gradient), over the caller's own face colour.
    return (
      <TouchableOpacity
        ref={ref}
        {...props}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={[
          style,
          styles.glossy,
          { borderColor: _variant === 'primary' ? colors.primaryDark : colors.glossButtonEdge },
        ]}
      >
        {children}
        <View pointerEvents="none" style={styles.sheen} testID="gloss-sheen" />
      </TouchableOpacity>
    )
  }
  if (current === 'glass') {
    return (
      <TouchableOpacity
        ref={ref}
        {...props}
        onPressIn={onPressIn}
        onPressOut={onPressOut}
        style={[style, { borderWidth: 1, borderColor: colors.glassBorder }]}
      >
        {children}
      </TouchableOpacity>
    )
  }
  return (
    <TouchableOpacity ref={ref} {...props} style={style} onPressIn={onPressIn} onPressOut={onPressOut}>
      {children}
    </TouchableOpacity>
  )
})

const styles = StyleSheet.create({
  glossy: { borderWidth: 1, overflow: 'hidden' },
  sheen: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '50%',
    backgroundColor: 'rgba(255, 255, 255, 0.24)',
  },
})
