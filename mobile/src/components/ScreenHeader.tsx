import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { Icon } from '@/components/Icon'
import { fonts } from '../constants/fonts'
import { Bar } from '@/components/style/Bar'
import { TitleBar } from '@/components/style/TitleBar'
import { uiStyle } from '@/constants/uiStyle'

interface ScreenHeaderProps {
  title: string
  onBack: () => void
  /** Centers the title, giving the back button and the right-side slot
   * matching fixed widths so it truly centers (GroupMembersScreen,
   * SearchScreen, both of which show a dynamic-length title). Off by
   * default: the title just sits between the back button and the
   * right-side slot without being forced to center (FavoritesScreen,
   * NotificationsScreen, PostDetailScreen). */
  centered?: boolean
  /** Custom right-side content, e.g. NotificationsScreen's "mark all read"
   * button. Defaults to an invisible spacer that balances the back button. */
  right?: React.ReactNode
}

export function ScreenHeader({ title, onBack, centered = false, right }: ScreenHeaderProps) {
  const { t } = useTranslation()

  // Famlin 95: the header is a window title bar, white text on the gradient.
  if (uiStyle.current === 'bevel') {
    return (
      <TitleBar style={styles.titleBar} testID="screen-title-bar">
        <TouchableOpacity onPress={onBack} style={[styles.backButton, centered && styles.backButtonCentered]}>
          <Icon name="arrow-left" size={18} color={colors.titleBarText} />
          <Text style={[styles.backButtonText, styles.onTitleBar]}>{t('common.back')}</Text>
        </TouchableOpacity>
        <Text
          style={[styles.headerTitle, styles.onTitleBar, styles.titleBarTitle, centered && styles.headerTitleCentered]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {right !== undefined ? right : <View style={[styles.headerRight, centered && styles.headerRightCentered]} />}
      </TitleBar>
    )
  }

  // Glossy '07: Bar draws the glossy navigation bar; the texts turn white
  // with the design's dark emboss.
  const glossy = uiStyle.current === 'glossy'
  return (
    <Bar variant="header" style={styles.header}>
      <TouchableOpacity onPress={onBack} style={[styles.backButton, centered && styles.backButtonCentered]}>
        <Icon name="arrow-left" size={18} color={glossy ? colors.titleBarText : colors.primary} />
        <Text style={[styles.backButtonText, glossy && styles.onGloss]}>{t('common.back')}</Text>
      </TouchableOpacity>
      <Text
        style={[styles.headerTitle, glossy && styles.onGloss, centered && styles.headerTitleCentered]}
        numberOfLines={1}
      >
        {title}
      </Text>
      {right !== undefined ? right : <View style={[styles.headerRight, centered && styles.headerRightCentered]} />}
    </Bar>
  )
}

const styles = StyleSheet.create({
  titleBar: { minHeight: 44, paddingHorizontal: 8, justifyContent: 'space-between' },
  onTitleBar: { color: colors.titleBarText },
  titleBarTitle: { flexShrink: 1 },
  onGloss: {
    color: colors.titleBarText,
    textShadowColor: 'rgba(0, 0, 0, 0.35)',
    textShadowOffset: { width: 0, height: -1 },
    textShadowRadius: 0,
  },
  header: {
    backgroundColor: colors.surface,
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 4,
  },
  backButtonCentered: {
    width: 90,
  },
  backButtonText: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.primary,
  },
  headerTitle: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  headerTitleCentered: {
    flex: 1,
    textAlign: 'center',
  },
  headerRight: {
    width: 70,
  },
  headerRightCentered: {
    width: 90,
  },
})
