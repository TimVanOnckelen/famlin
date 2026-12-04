import React, { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'

import { Surface } from './Surface'

export interface BarProps extends ViewProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'header' | 'bottom'
}

// A `View` drop-in for header/top bars. Same per-style drawing as `Surface`
// (flat adds nothing; bevel a raised edge; glass blur + edge).
export const Bar = forwardRef<React.ComponentRef<typeof View>, BarProps>(function Bar(
  { variant: _variant, ...props },
  ref
) {
  return <Surface ref={ref} {...props} />
})
