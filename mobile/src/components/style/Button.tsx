import React, { forwardRef, useState } from 'react'
import { TouchableOpacity, type GestureResponderEvent, type TouchableOpacityProps } from 'react-native'

import { colors } from '../../constants/colors'
import { uiStyle } from '../../constants/uiStyle'
import { BevelInner, bevelOuterStyle } from './bevel'

export interface ButtonProps extends TouchableOpacityProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'primary' | 'secondary' | 'ghost'
  /** Bevel only: draw the pressed-in (design's `.on`) state, like a toggled taskbar button. */
  active?: boolean
}

// A `TouchableOpacity` drop-in (keeps its opacity feedback). Bevel: a raised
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
