import React from 'react'
import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs'

import { colors } from '../../constants/colors'
import { uiStyle } from '../../constants/uiStyle'
import { GlassBackdrop } from './GlassBackdrop'

// The tab bar slot for styles: flat renders the stock bar with the props
// unchanged (tabBarStyle etc. still come from the navigator's screenOptions);
// bevel adds a raised top edge, glass a blur behind the bar.
export function StyledTabBar(props: BottomTabBarProps) {
  const current = uiStyle.current
  if (current === 'social') {
    // Top tab row: each item carries a 3px bottom edge, the accent while
    // focused. The row's own look (white, border-bottom, no labels) comes
    // from MainTabs' screenOptions.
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
    return <BottomTabBar {...props} descriptors={descriptors} />
  }
  if (current !== 'bevel' && current !== 'glass') return <BottomTabBar {...props} />

  const descriptors = Object.fromEntries(
    Object.entries(props.descriptors).map(([key, descriptor]) => [
      key,
      {
        ...descriptor,
        options: {
          ...descriptor.options,
          tabBarStyle: [
            descriptor.options.tabBarStyle,
            current === 'bevel'
              ? { borderTopWidth: 2, borderTopColor: colors.bevelLight }
              : { borderTopWidth: 1, borderTopColor: colors.glassBorder },
          ],
          ...(current === 'glass' ? { tabBarBackground: () => <GlassBackdrop /> } : {}),
        },
      },
    ])
  ) as BottomTabBarProps['descriptors']
  return <BottomTabBar {...props} descriptors={descriptors} />
}
