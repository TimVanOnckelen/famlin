import type React from 'react'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'

export interface TabItem {
  key: string
  name: string
  focused: boolean
  label: string
  badge?: string | number
  icon?: (props: { focused: boolean; color: string; size: number }) => React.ReactNode
  accessibilityLabel?: string
  testID?: string
  /** Emits `tabPress` like the stock bar (so a screen's `preventDefault` listener still works) and navigates. */
  press: () => void
}

// The tabs a custom bar draws, with the same press semantics as the stock
// BottomTabBar: emit `tabPress`, navigate unless prevented or already focused.
export function getTabItems({ state, descriptors, navigation }: BottomTabBarProps): TabItem[] {
  return state.routes.map((route, index) => {
    const { options } = descriptors[route.key]
    const focused = state.index === index
    const label =
      typeof options.tabBarLabel === 'string'
        ? options.tabBarLabel
        : typeof options.title === 'string'
          ? options.title
          : route.name
    return {
      key: route.key,
      name: route.name,
      focused,
      label,
      badge: options.tabBarBadge,
      icon: options.tabBarIcon as TabItem['icon'],
      accessibilityLabel: options.tabBarAccessibilityLabel,
      testID: options.tabBarButtonTestID,
      press: () => {
        const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
        if (!focused && !event.defaultPrevented) navigation.navigate(route.name, route.params)
      },
    }
  })
}
