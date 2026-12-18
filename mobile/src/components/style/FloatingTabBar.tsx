import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'

import { colors } from '../../constants/colors'
import { uiLayout } from '../../constants/uiStyle'
import { elevation } from '../../constants/elevation'
import { fonts } from '../../constants/fonts'
import { Icon } from '../Icon'
import { useOpenSearch } from '../../hooks/useOpenSearch'
import { GlassBackdrop } from './GlassBackdrop'
import { getTabItems } from './tabItems'

// Height the floating bar occupies above the screen's bottom safe area: the
// 62px search button, its 22px lift, and a margin. Screens add this (plus the
// inset) as bottom padding so the last post isn't hidden underneath it.
export const FLOATING_BAR_CLEARANCE = 62 + 22 + 24

/**
 * Bottom padding a tab screen's scroll content needs so its last item can
 * scroll clear of the floating tab bar, while the content itself still runs
 * underneath the bar (like the feed's). 0 for every other tab bar layout.
 */
export function useTabBarClearance(): number {
  const insets = useSafeAreaInsets()
  return uiLayout.current.mobileTabBar === 'floating' ? FLOATING_BAR_CLEARANCE + insets.bottom : 0
}

// Liquid Glass's floating tab bar (design `nav.glass` + search): a rounded pill
// detached from the screen edges, blurred over the content that scrolls under
// it, with the focused tab in a lighter pill, and a round glass search button
// beside it (search is per family, see useOpenSearch).
export function FloatingTabBar(props: BottomTabBarProps) {
  const { t } = useTranslation()
  const insets = useSafeAreaInsets()
  const { available, openSearch } = useOpenSearch()
  const items = getTabItems(props)

  return (
    <View
      pointerEvents="box-none"
      style={[styles.wrap, { bottom: 22 + Math.max(insets.bottom - 14, 0) }]}
      testID="floating-tab-bar"
    >
      <View style={styles.bar} accessibilityRole="tablist">
        <GlassBackdrop radius={999} />
        {items.map((item) => {
          const color = item.focused ? colors.primary : colors.textTitle
          return (
            <TouchableOpacity
              key={item.key}
              style={[styles.tab, item.focused && styles.tabActive]}
              onPress={item.press}
              accessibilityRole="tab"
              accessibilityLabel={item.accessibilityLabel ?? item.label}
              accessibilityState={{ selected: item.focused }}
              testID={`tab-${item.name}`}
            >
              {item.icon?.({ focused: item.focused, color, size: 22 })}
              <Text style={[styles.label, { color }]} numberOfLines={1}>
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
      </View>
      {available && (
        <TouchableOpacity
          style={styles.search}
          onPress={openSearch}
          accessibilityRole="button"
          accessibilityLabel={t('tabs.search')}
          testID="floating-search"
        >
          <GlassBackdrop radius={31} />
          <Icon name="search" size={22} color={colors.textTitle} />
        </TouchableOpacity>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  bar: {
    flex: 1,
    flexDirection: 'row',
    padding: 4,
    borderRadius: 999,
    backgroundColor: colors.floatBg,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    ...elevation.floating,
  },
  tab: {
    flex: 1,
    height: 54,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  tabActive: { backgroundColor: colors.tabPillBg },
  label: { fontFamily: fonts.bold, fontSize: 10 },
  badge: {
    position: 'absolute',
    top: 5,
    left: '54%',
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 11, color: colors.white },
  search: {
    width: 62,
    height: 62,
    borderRadius: 31,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.floatBg,
    borderWidth: 1,
    borderColor: colors.glassBorder,
    ...elevation.floating,
  },
})
