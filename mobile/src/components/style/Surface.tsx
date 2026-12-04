import React, { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'

import { uiStyle } from '../../constants/uiStyle'

export interface SurfaceProps extends ViewProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'card' | 'section' | 'sheet'
}

// A `View` drop-in. Later styles (bevel/gloss/glass) hook in here by reading
// `uiStyle.current`; for every style today it adds nothing to the caller's.
export const Surface = forwardRef<React.ComponentRef<typeof View>, SurfaceProps>(function Surface(
  { variant: _variant, ...props },
  ref
) {
  void uiStyle.current
  return <View ref={ref} {...props} />
})
