import React, { forwardRef, useState } from 'react'
import { TouchableOpacity, type GestureResponderEvent, type TouchableOpacityProps } from 'react-native'

import { colors } from '../../constants/colors'
import { uiStyle } from '../../constants/uiStyle'

export interface ButtonProps extends TouchableOpacityProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'primary' | 'secondary' | 'ghost'
}

// A `TouchableOpacity` drop-in (keeps its opacity feedback). Bevel: a raised
// 2px edge that inverts (sunken) while pressed. Glass: a 1px glass edge.
export const Button = forwardRef<React.ComponentRef<typeof TouchableOpacity>, ButtonProps>(function Button(
  { variant: _variant, style, onPressIn, onPressOut, ...props },
  ref
) {
  const [pressed, setPressed] = useState(false)
  const current = uiStyle.current

  if (current === 'bevel') {
    const [hi, lo] = pressed ? [colors.bevelDark, colors.bevelLight] : [colors.bevelLight, colors.bevelDark]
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
        style={[
          style,
          {
            borderWidth: 2,
            borderTopColor: hi,
            borderLeftColor: hi,
            borderBottomColor: lo,
            borderRightColor: lo,
          },
        ]}
      />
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
      />
    )
  }
  return <TouchableOpacity ref={ref} {...props} style={style} onPressIn={onPressIn} onPressOut={onPressOut} />
})
