import React, { forwardRef } from 'react'
import { TouchableOpacity, type TouchableOpacityProps } from 'react-native'

import { uiStyle } from '../../constants/uiStyle'

export interface ButtonProps extends TouchableOpacityProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'primary' | 'secondary' | 'ghost'
}

// A `TouchableOpacity` drop-in (keeps its opacity feedback). Later styles hook
// in here by reading `uiStyle.current`; for every style today it adds nothing.
export const Button = forwardRef<React.ComponentRef<typeof TouchableOpacity>, ButtonProps>(function Button(
  { variant: _variant, ...props },
  ref
) {
  void uiStyle.current
  return <TouchableOpacity ref={ref} {...props} />
})
