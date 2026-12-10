import React, { forwardRef } from 'react'
import { View, type ViewProps } from 'react-native'

import { uiStyle } from '../../constants/uiStyle'
import { colors } from '../../constants/colors'
import { GlossBar } from './GlossBar'
import { Surface } from './Surface'

export interface BarProps extends ViewProps {
  /** Only a hook for later built-in styles; has no effect on 'flat'. */
  variant?: 'header' | 'bottom'
}

// A `View` drop-in for header/top bars. Same per-style drawing as `Surface`
// (flat adds nothing; bevel a raised edge; glass blur + edge; glossy headers a glossy bar).
export const Bar = forwardRef<React.ComponentRef<typeof View>, BarProps>(function Bar(
  { variant: _variant, ...props },
  ref
) {
  // Glossy: headers are the steel-blue glossy navigation bar.
  if (uiStyle.current === 'glossy' && _variant === 'header') {
    const { style, children, testID } = props
    return (
      <GlossBar
        ref={ref}
        testID={testID}
        style={[
          style,
          { backgroundColor: colors.glossBarMid, borderBottomWidth: 1, borderBottomColor: colors.glossBarEdge },
        ]}
      >
        {children}
      </GlossBar>
    )
  }
  return <Surface ref={ref} {...props} />
})
