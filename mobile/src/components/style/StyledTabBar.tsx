import React from 'react'
import { BottomTabBar, type BottomTabBarProps } from '@react-navigation/bottom-tabs'

import { uiStyle } from '../../constants/uiStyle'

// The tab bar slot for later styles: they hook in here by reading
// `uiStyle.current`. Today it renders the stock bar with the props unchanged
// (tabBarStyle etc. still come from the navigator's screenOptions).
export function StyledTabBar(props: BottomTabBarProps) {
  void uiStyle.current
  return <BottomTabBar {...props} />
}
