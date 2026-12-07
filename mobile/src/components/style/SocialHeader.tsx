import React from 'react'
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'

import { colors } from '../../constants/colors'
import { fonts } from '../../constants/fonts'
import { getBranding } from '../../branding'
import { Icon } from '../Icon'
import { useChatEntry } from '../../hooks/useChatEntry'
import { useOpenSearch } from '../../hooks/useOpenSearch'

// Social's feed header (the design's `header` above the tab row): the
// "famlin" wordmark and three round 40px buttons — new post, search, chat
// with its unread badge. It is drawn by the tab bar (above the top tab row)
// rather than by FeedScreen, which is why it also owns the top safe-area inset.
export function SocialHeader() {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const insets = useSafeAreaInsets()
  const { showChat, unreadTotal, openChat } = useChatEntry()
  const { available, openSearch } = useOpenSearch()

  return (
    <View testID="social-header" style={[styles.header, { paddingTop: insets.top + 8 }]}>
      <Text style={styles.wordmark} numberOfLines={1} accessibilityRole="header">
        {getBranding()?.name ?? 'famlin'}
      </Text>
      <TouchableOpacity
        style={styles.round}
        onPress={() => navigation.navigate('NewPost')}
        accessibilityRole="button"
        accessibilityLabel={t('newPost.title')}
      >
        <Icon name="plus" size={20} color={colors.textTitle} />
      </TouchableOpacity>
      {available && (
        <TouchableOpacity
          style={styles.round}
          onPress={openSearch}
          accessibilityRole="button"
          accessibilityLabel={t('tabs.search')}
        >
          <Icon name="search" size={20} color={colors.textTitle} />
        </TouchableOpacity>
      )}
      {showChat && (
        <TouchableOpacity
          style={styles.round}
          onPress={openChat}
          accessibilityRole="button"
          accessibilityLabel={t('tabs.chat')}
        >
          <Icon name="message-circle" size={20} color={colors.textTitle} />
          {unreadTotal > 0 && (
            <View style={styles.badge} testID="social-chat-badge">
              <Text style={styles.badgeText}>{unreadTotal > 9 ? '9+' : unreadTotal}</Text>
            </View>
          )}
        </TouchableOpacity>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 12,
    paddingBottom: 4,
  },
  wordmark: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 28,
    letterSpacing: -0.56,
    color: colors.primary,
  },
  round: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.iconButtonBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 18,
    height: 18,
    borderRadius: 9,
    paddingHorizontal: 4,
    backgroundColor: colors.badge,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badgeText: { fontFamily: fonts.bold, fontSize: 11, color: colors.white },
})
