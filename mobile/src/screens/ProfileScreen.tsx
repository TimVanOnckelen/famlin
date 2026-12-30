import React, { useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity, Alert, ActivityIndicator } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import { fetchMyGiftLists } from '@famlin/api-client'
import * as ImagePicker from 'expo-image-picker'
import Constants from 'expo-constants'

import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'
import { radii } from '@/constants/radii'
import { tabScreenEdges, uiStyle } from '@/constants/uiStyle'
import { KeyboardAwareScrollView } from '@/components/KeyboardAware'
import { Icon, type IconName } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { FamilyLinksSection } from '@/components/FamilyLinksSection'
import { Surface } from '@/components/style/Surface'
import { TabTitleBar } from '@/components/style/FeedChrome'
import { useTabBarClearance } from '@/components/style/FloatingTabBar'
import {
  LanguagePickerModal,
  styledBar,
  styles as sectionStyles,
  useProfileAvailability,
} from '@/components/profile/ProfileSettings'
import type { ProfileSection } from '@/screens/ProfileSectionScreen'
import { useAuthStore } from '@/stores/authStore'
import { useOutboxStore } from '@/stores/outboxStore'
import { updateMe } from '@/api/auth'
import { usePickAndUploadMedia } from '@/hooks/usePickAndUploadMedia'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { useThemeCatalog } from '@/hooks/useThemeCatalog'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { setLanguage } from '@/utils/storage'
import { formatDayMonth } from '@/i18n/utils'
import { SupportedLanguage } from '@/i18n'

interface Row {
  key: string
  icon: IconName
  label: string
  value?: string
  onPress: () => void
}

// The profile tab is a hub: who you are (avatar, name, gift lists, family
// links) and then short groups of rows, each opening its settings on its own
// screen (ProfileSectionScreen), like a phone's Settings app. Rows for
// features the server lacks are left out.
export function ProfileScreen() {
  const { t, i18n: i18nInstance } = useTranslation()
  const navigation = useNavigation<any>()
  const { user, logout, updateUser } = useAuthStore()
  const availability = useProfileAvailability()
  const giftListsSupport = useServerFeatureSupport('giftLists')
  const notificationLanguageSupported = useServerFeatureSupport('notificationLanguage') === 'supported'
  const theme = useThemeCatalog(i18nInstance.language || 'en')
  const [languageModalVisible, setLanguageModalVisible] = useState(false)
  const tabBarClearance = useTabBarClearance()

  // Signing out deletes posts still waiting in the outbox (they belong to
  // this account), so say so first.
  function confirmLogout() {
    const waiting = useOutboxStore.getState().entries.filter((entry) => entry.userId === user?.id).length
    if (waiting === 0) {
      void logout()
      return
    }
    Alert.alert(t('outbox.logoutTitle'), t('outbox.logoutMessage', { count: waiting }), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('profile.logout'), style: 'destructive', onPress: () => void logout() },
    ])
  }

  // "My gift lists" (issue #307): every gift list the user takes part in.
  const { data: giftLists = [] } = useQuery({
    queryKey: ['gift-lists'],
    queryFn: rememberNotFound('giftLists', fetchMyGiftLists),
    enabled: giftListsSupport !== 'unsupported',
    retry: retryUnlessNotFound,
  })

  const updateAvatar = useMutation({
    mutationFn: async (avatarUrl: string) => updateMe({ avatarUrl }),
    onSuccess: (updatedUser) => updateUser(updatedUser),
    onError: (err: any) => {
      Alert.alert(t('common.error'), err.response?.data?.error || err.message || t('newPost.alerts.uploadFailed'))
    },
  })

  const { pick: pickAvatarMedia, uploading: avatarUploading } = usePickAndUploadMedia({
    pickerOptions: {
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    },
    fileNamePrefix: 'avatar',
  })

  async function pickAvatar() {
    const result = await pickAvatarMedia()
    if (!result) return
    updateAvatar.mutate(result.urls[0])
  }

  async function handleLanguageChange(lang: SupportedLanguage) {
    await i18nInstance.changeLanguage(lang)
    await setLanguage(lang)
    setLanguageModalVisible(false)
    // Notifications follow the language chosen here. Best effort: a failure
    // only leaves them in the previous language.
    if (notificationLanguageSupported) updateMe({ language: lang }).catch(() => {})
  }

  const open = (section: ProfileSection) => () => navigation.navigate('ProfileSection', { section })
  const settingsRows: (Row | false)[] = [
    availability.showNotifications && {
      key: 'notifications',
      icon: 'bell',
      label: t('profile.notifications'),
      onPress: open('notifications'),
    },
    theme.show && {
      key: 'appearance',
      icon: 'droplet',
      label: t('profile.appearance.title'),
      value: theme.textFor(theme.resolved.id).name,
      onPress: () => navigation.navigate('Themes'),
    },
    {
      key: 'language',
      icon: 'globe',
      label: t('profile.language'),
      value: t(`profile.languages.${i18nInstance.language as SupportedLanguage}`),
      onPress: () => setLanguageModalVisible(true),
    },
  ]
  const accountRows: (Row | false)[] = [
    availability.showAccount && { key: 'account', icon: 'lock', label: t('profile.account'), onPress: open('account') },
    availability.showCalendar && {
      key: 'calendar',
      icon: 'calendar',
      label: t('profile.calendarFeed.title'),
      onPress: open('calendar'),
    },
    availability.showMyImmich && {
      key: 'myImmich',
      icon: 'image',
      label: t('myImmich.title'),
      onPress: open('myImmich'),
    },
    availability.showExport && { key: 'data', icon: 'download', label: t('profile.yourData'), onPress: open('data') },
    availability.showDevices && {
      key: 'devices',
      icon: 'smartphone',
      label: t('profile.devicesShort'),
      onPress: open('devices'),
    },
  ]
  const aboutRows: Row[] = [
    {
      key: 'about',
      icon: 'info',
      label: t('profile.about'),
      value: Constants.expoConfig?.version,
      onPress: open('about'),
    },
  ]

  return (
    <SafeAreaView style={sectionStyles.container} edges={tabScreenEdges()}>
      {styledBar && <TabTitleBar title={t('profile.title')} icon="user" />}
      <KeyboardAwareScrollView
        contentContainerStyle={[sectionStyles.content, !!tabBarClearance && { paddingBottom: tabBarClearance + 16 }]}
      >
        {!styledBar && (
          <View style={sectionStyles.header}>
            <Text style={sectionStyles.headerTitle}>{t('profile.title')}</Text>
          </View>
        )}

        <Surface variant="section" style={[sectionStyles.section, styles.identity]}>
          <TouchableOpacity
            onPress={pickAvatar}
            disabled={avatarUploading}
            accessibilityLabel={t('profile.changePhoto')}
          >
            <Avatar name={user?.name || '?'} avatarUrl={user?.avatarUrl} size={64} />
            <View style={styles.avatarEditBadge}>
              {avatarUploading ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <Icon name="camera" size={12} color={colors.white} />
              )}
            </View>
          </TouchableOpacity>
          <View style={styles.identityText}>
            <Text style={styles.name} numberOfLines={1}>
              {user?.name}
            </Text>
            <Text style={styles.email} numberOfLines={1}>
              {user?.email}
            </Text>
            {user?.isAdmin && (
              <View style={styles.adminBadge}>
                <Text style={styles.adminBadgeText}>{t('profile.adminBadge')}</Text>
              </View>
            )}
          </View>
        </Surface>

        {giftLists.length > 0 && (
          <Surface variant="section" style={sectionStyles.section}>
            <Text style={sectionStyles.sectionTitle}>{t('profile.myGiftLists')}</Text>
            {giftLists.map((post) => (
              <TouchableOpacity
                key={post.id}
                style={sectionStyles.giftListRow}
                onPress={() => navigation.navigate('GiftList', { postId: post.id })}
              >
                <Icon name="gift" size={18} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={sectionStyles.settingLabel}>{post.giftList?.title}</Text>
                  <Text style={sectionStyles.settingDescription}>
                    {[
                      post.giftList?.occasionDate && formatDayMonth(post.giftList.occasionDate),
                      post.group?.name,
                      post.giftList?.myRecipient && t('giftList.buyingFor', { name: post.giftList.myRecipient.name }),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                </View>
                <Icon name="chevron-right" size={18} color={colors.textMuted} />
              </TouchableOpacity>
            ))}
          </Surface>
        )}

        <FamilyLinksSection />

        <RowGroup rows={settingsRows} />
        <RowGroup rows={accountRows} />
        <RowGroup rows={aboutRows} />

        <TouchableOpacity style={styles.logout} onPress={confirmLogout} accessibilityRole="button">
          <Icon name="log-out" size={18} color={colors.danger} />
          <Text style={styles.logoutText}>{t('profile.logout')}</Text>
        </TouchableOpacity>

        <LanguagePickerModal
          visible={languageModalVisible}
          onClose={() => setLanguageModalVisible(false)}
          selectedLanguage={(i18nInstance.language as SupportedLanguage) || 'en'}
          onSelect={handleLanguageChange}
        />
      </KeyboardAwareScrollView>
    </SafeAreaView>
  )
}

/** A grouped list of tappable rows (icon, label, optional value, chevron) with hairlines between them. */
function RowGroup({ rows }: { rows: (Row | false)[] }) {
  const visible = rows.filter((row): row is Row => !!row)
  if (visible.length === 0) return null
  return (
    <Surface variant="section" style={[sectionStyles.section, styles.group]}>
      {visible.map((row, index) => (
        <TouchableOpacity
          key={row.key}
          style={[styles.row, index > 0 && styles.rowDivider]}
          onPress={row.onPress}
          accessibilityRole="button"
          accessibilityLabel={row.value ? `${row.label}, ${row.value}` : row.label}
        >
          <View style={styles.rowIcon}>
            <Icon name={row.icon} size={18} color={colors.primary} />
          </View>
          <Text style={styles.rowLabel} numberOfLines={1}>
            {row.label}
          </Text>
          {!!row.value && (
            <Text style={styles.rowValue} numberOfLines={1}>
              {row.value}
            </Text>
          )}
          <Icon name="chevron-right" size={18} color={colors.textMuted} />
        </TouchableOpacity>
      ))}
    </Surface>
  )
}

const social = uiStyle.current === 'social'

const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  identityText: { flex: 1, minWidth: 0 },
  avatarEditBadge: {
    position: 'absolute',
    bottom: -2,
    right: -2,
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { fontFamily: fonts.extrabold, fontSize: 20, color: colors.textTitle },
  email: { fontFamily: fonts.semibold, fontSize: 14, color: colors.textMuted, marginTop: 2 },
  adminBadge: {
    alignSelf: 'flex-start',
    marginTop: 8,
    backgroundColor: colors.milestone,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: radii.pill,
  },
  adminBadgeText: { fontFamily: fonts.extrabold, fontSize: 11, color: colors.white },
  // Rows run edge to edge inside the group; the padding moves onto each row.
  group: { paddingVertical: 0, paddingHorizontal: 0, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16 },
  rowDivider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginLeft: 0 },
  rowIcon: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: colors.iconButtonBg === 'transparent' ? colors.chipBg : colors.iconButtonBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowLabel: { flex: 1, fontFamily: fonts.bold, fontSize: 15, color: colors.textTitle },
  rowValue: { maxWidth: '45%', fontFamily: fonts.semibold, fontSize: 14, color: colors.textMuted },
  logout: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 52,
    marginTop: 8,
    marginHorizontal: social ? 16 : 0,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.danger,
    backgroundColor: colors.surface,
  },
  logoutText: { fontFamily: fonts.extrabold, fontSize: 15, color: colors.danger },
})
