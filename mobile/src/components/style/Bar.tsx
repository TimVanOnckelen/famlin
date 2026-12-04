import React, { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'

import { uiStyle } from '../../constants/uiStyle'

export interface BarProps extends ViewProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'header' | 'bottom'
}

// A `View` drop-in for header/top bars. Later styles hook in here by reading
// `uiStyle.current`; for every style today it adds nothing to the caller's.
export const Bar = forwardRef<React.ComponentRef<typeof View>, BarProps>(function Bar(
  { variant: _variant, ...props },
  ref
) {
  void uiStyle.current
  return <View ref={ref} {...props} />
})
