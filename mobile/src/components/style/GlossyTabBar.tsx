import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { colors } from '../../constants/colors'
import { fonts } from '../../constants/fonts'
import { GlossBar } from './GlossBar'
import { getTabItems } from './tabItems'

// Glossy '07's bottom navigation: a black glossy bar, each tab an icon over a
// small bold label, the focused one lit (soft white well, white label, blue
// icon). The icon is whatever the navigator's `tabBarIcon` draws, tinted.
export function GlossyTabBar(props: BottomTabBarProps) {
  const insets = useSafeAreaInsets()
  const items = getTabItems(props)
  return (
    <GlossBar tone="tab" testID="glossy-tab-bar" style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 3) }]}>
      {items.map((item) => {
        const color = item.focused ? colors.glossTabActive : colors.glossTabInactive
        return (
          <TouchableOpacity
            key={item.key}
            style={[styles.tab, item.focused && styles.tabOn]}
            onPress={item.press}
            accessibilityRole="tab"
            accessibilityLabel={item.accessibilityLabel ?? item.label}
            accessibilityState={{ selected: item.focused }}
            testID={`tab-${item.name}`}
          >
            {item.icon?.({ focused: item.focused, color, size: 24 })}
            <Text style={[styles.label, item.focused && styles.labelOn]} numberOfLines={1}>
              {item.label}
            </Text>
            {item.badge !== undefined && (
              <View style={styles.badge}>
                <Text style={styles.badgeText}>{item.badge}</Text>
              </View>
            )}
          </TouchableOpacity>
        )
      })}
    </GlossBar>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    gap: 4,
    paddingTop: 3,
    paddingHorizontal: 4,
    borderTopWidth: 1,
    borderTopColor: colors.glossTabMid,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    paddingVertical: 4,
  },
  tabOn: { backgroundColor: 'rgba(255, 255, 255, 0.14)' },
  label: { fontFamily: fonts.bold, fontSize: 10, color: colors.glossTabInactive },
  labelOn: { color: colors.white },
  badge: {
    position: 'absolute',
    top: 0,
    left: '52%',
    minWidth: 18,
    height: 18,
    paddingHorizontal: 4,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: colors.white,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 10, color: colors.white },
})
