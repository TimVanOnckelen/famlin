import React from 'react'
import { View } from 'react-native'
import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs'

import { colors } from '../../constants/colors'
import { uiLayout, uiStyle } from '../../constants/uiStyle'
import { FloatingTabBar } from './FloatingTabBar'
import { GlossyTabBar } from './GlossyTabBar'
import { SocialHeader } from './SocialHeader'
import { TaskbarTabBar } from './TaskbarTabBar'

// Social's top tab row: each item carries a 3px bottom edge, the accent while
// focused. The row's own look (white, border-bottom, no labels) comes from
// MainTabs' screenOptions. The header (SocialHeader) is drawn above the row on
// every tab, so the top chrome stays put while switching tabs, and the row's
// own top safe-area padding moves to that header.
function SocialTabBar(props: BottomTabBarProps) {
  const focusedKey = props.state.routes[props.state.index]?.key
  const descriptors = Object.fromEntries(
    Object.entries(props.descriptors).map(([key, descriptor]) => [
      key,
      {
        ...descriptor,
        options: {
          ...descriptor.options,
          tabBarItemStyle: [
            descriptor.options.tabBarItemStyle,
            { borderBottomWidth: 3, borderBottomColor: key === focusedKey ? colors.primary : 'transparent' },
          ],
        },
      },
    ])
  ) as BottomTabBarProps['descriptors']
  return (
    <View>
      <SocialHeader />
      <BottomTabBar {...props} descriptors={descriptors} insets={{ ...props.insets, top: 0 }} />
    </View>
  )
}

// The tab bar slot: WHERE the bar sits comes from the theme's layout
// (`uiLayout.mobileTabBar`), HOW it looks from the style. `top` draws the top
// tab row under the feed header, `floating` the floating pill; `bottom` is the
// style's own skin (bevel a taskbar, glossy a black glossy bar, the rest the
// stock bar with the props unchanged — tabBarStyle etc. come from the
// navigator's screenOptions). Each style's default layout is today's look.
export function StyledTabBar(props: BottomTabBarProps) {
  const placement = uiLayout.current.mobileTabBar
  if (placement === 'top') return <SocialTabBar {...props} />
  if (placement === 'floating') return <FloatingTabBar {...props} />
  const current = uiStyle.current
  if (current === 'bevel') return <TaskbarTabBar {...props} />
  if (current === 'glossy') return <GlossyTabBar {...props} />
  return <BottomTabBar {...props} />
}
