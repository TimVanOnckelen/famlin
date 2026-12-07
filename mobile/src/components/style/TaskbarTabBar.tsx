import React from 'react'
import { StyleSheet, Text, View } from 'react-native'
import type { BottomTabBarProps } from '@react-navigation/bottom-tabs'
import { useNavigation } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'

import { colors } from '../../constants/colors'
import { fonts } from '../../constants/fonts'
import { Icon } from '../Icon'
import { Button } from './Button'
import { getTabItems } from './tabItems'

// Famlin 95's bottom navigation, drawn as a taskbar (design `nav`): raised
// text buttons, the focused one pressed in and bold, and the 56px accent "+"
// (new post) button between the second and third tab. No icons, like the
// design. There is no "Start" button in the design, so none is drawn.
export function TaskbarTabBar(props: BottomTabBarProps) {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const insets = useSafeAreaInsets()
  const items = getTabItems(props)

  const buttons = items.flatMap((item, index) => {
    const button = (
      <Button
        key={item.key}
        active={item.focused}
        style={styles.tab}
        onPress={item.press}
        accessibilityRole="tab"
        accessibilityLabel={item.accessibilityLabel ?? item.label}
        accessibilityState={{ selected: item.focused }}
        testID={`tab-${item.name}`}
      >
        <Text style={[styles.label, item.focused && styles.labelActive]} numberOfLines={1}>
          {item.label}
        </Text>
        {item.badge !== undefined && (
          <View style={styles.badge}>
            <Text style={styles.badgeText}>{item.badge}</Text>
          </View>
        )}
      </Button>
    )
    if (index !== 1) return [button]
    return [
      button,
      <Button
        key="new-post"
        style={styles.plus}
        onPress={() => navigation.navigate('NewPost')}
        accessibilityRole="button"
        accessibilityLabel={t('newPost.title')}
        testID="taskbar-new-post"
      >
        <Icon name="plus" size={22} color={colors.white} />
      </Button>,
    ]
  })

  return (
    <View
      accessibilityRole="tablist"
      style={[styles.bar, { paddingBottom: Math.max(insets.bottom, 4) }]}
      testID="taskbar"
    >
      {buttons}
    </View>
  )
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 6,
    paddingHorizontal: 5,
    backgroundColor: colors.bevelFace,
  },
  tab: {
    flex: 1,
    minWidth: 0,
    minHeight: 44,
    padding: 4,
    backgroundColor: colors.bevelFace,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { fontFamily: fonts.regular, fontSize: 14, color: colors.textBody },
  labelActive: { fontFamily: fonts.bold },
  plus: {
    width: 56,
    minHeight: 52,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: 2,
    right: 2,
    minWidth: 16,
    height: 16,
    paddingHorizontal: 3,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 11, color: colors.white },
})
