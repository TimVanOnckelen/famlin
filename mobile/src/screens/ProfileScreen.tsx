import React, { useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Switch,
  ScrollView,
  Modal,
  Alert,
  ActivityIndicator,
  TextInput,
  KeyboardAvoidingView,
} from 'react-native'
import { KeyboardAwareScrollView } from '@/components/KeyboardAware'
import { SafeAreaView } from 'react-native-safe-area-context'
import { tabScreenEdges, uiStyle } from '@/constants/uiStyle'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useNavigation } from '@react-navigation/native'
import { fetchMyGiftLists, fetchMyDevices, isNotFoundError } from '@famlin/api-client'
import * as ImagePicker from 'expo-image-picker'
import Constants from 'expo-constants'
import { File, Paths } from 'expo-file-system'
import * as Sharing from 'expo-sharing'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { elevation } from '@/constants/elevation'
import { Logo } from '@/components/Logo'
import { Icon } from '@/components/Icon'
import { Avatar } from '@/components/Avatar'
import { CalendarFeedSection } from '@/components/CalendarFeedSection'
import { FamilyLinksSection } from '@/components/FamilyLinksSection'
import { AppearanceSection } from '@/components/AppearanceSection'
import { profileSectionStyles } from '@/components/profileSectionStyles'
import { useAuthStore } from '@/stores/authStore'
import { useScrollDiagnosticsStore } from '@/stores/scrollDiagnosticsStore'
import {
  updateMe,
  changePassword,
  deleteAccount,
  getMyExportRequest,
  fetchNotificationConfig,
  NotificationPrefs,
} from '@/api/auth'
import { usePickAndUploadMedia } from '@/hooks/usePickAndUploadMedia'
import { useServerInfo, useServerFeatureSupport } from '@/hooks/useServerInfo'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { setLanguage } from '@/utils/storage'
import { formatDayMonth } from '@/i18n/utils'
import { SUPPORTED_LANGUAGES, SupportedLanguage } from '@/i18n'
import { Surface } from '@/components/style/Surface'
import { TabTitleBar } from '@/components/style/FeedChrome'

export function ProfileScreen() {
  const { t, i18n: i18nInstance } = useTranslation()
  const navigation = useNavigation<any>()
  // Sections backed by an endpoint an older server may lack (issue #380):
  // hidden, with no request sent, when the server says it lacks the
  // feature. On a server too old to say ('unknown'), the queries run and a
  // 404 hides their section; the export/delete buttons stay and explain a
  // 404 instead (featureUnavailable).
  const giftListsSupport = useServerFeatureSupport('giftLists')
  const devicesSupport = useServerFeatureSupport('deviceDiagnostics')
  const directMessagesSupport = useServerFeatureSupport('directMessages')
  const showExport = useServerFeatureSupport('memberExport') !== 'unsupported'
  const showAccountDeletion = useServerFeatureSupport('accountDeletion') !== 'unsupported'
  // "My gift lists" (issue #307): every gift list the user takes part in.
  const { data: giftLists = [] } = useQuery({
    queryKey: ['gift-lists'],
    queryFn: rememberNotFound('giftLists', fetchMyGiftLists),
    enabled: giftListsSupport !== 'unsupported',
    retry: retryUnlessNotFound,
  })
  const devicesQuery = useQuery({
    queryKey: ['my-devices'],
    queryFn: rememberNotFound('deviceDiagnostics', fetchMyDevices),
    enabled: devicesSupport !== 'unsupported',
    retry: retryUnlessNotFound,
  })
  const { data: devices = [], isLoading: devicesLoading } = devicesQuery
  // Known-supported: show it (with its spinner) right away. Unknown: only
  // once the list actually loaded, so an older server's 404 never flashes it.
  const showDevices = devicesSupport === 'supported' ? !isNotFoundError(devicesQuery.error) : devicesQuery.isSuccess
  const { user, logout, serverUrl, updateUser } = useAuthStore()
  const queryClient = useQueryClient()
  const [languageModalVisible, setLanguageModalVisible] = useState(false)
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [passwordSuccess, setPasswordSuccess] = useState(false)
  const [deleteModalVisible, setDeleteModalVisible] = useState(false)
  const [deleteConfirmation, setDeleteConfirmation] = useState('')
  const [deleteError, setDeleteError] = useState<string | null>(null)

  const { data: notificationConfig } = useQuery({
    queryKey: ['notification-config'],
    queryFn: fetchNotificationConfig,
  })
  const showPush = notificationConfig?.pushEnabled ?? true
  const showEmail = notificationConfig?.emailEnabled ?? true

  const { data: serverInfo } = useServerInfo()
  const scrollDiagnostics = useScrollDiagnosticsStore((s) => s.enabled)
  const setScrollDiagnostics = useScrollDiagnosticsStore((s) => s.setEnabled)

  const updatePrefs = useMutation({
    mutationFn: async (prefs: NotificationPrefs) => {
      const response = await updateMe(prefs)
      return response
    },
    onSuccess: (updatedUser) => {
      updateUser(updatedUser)
      queryClient.invalidateQueries({ queryKey: ['me'] })
    },
  })

  const updateAvatar = useMutation({
    mutationFn: async (avatarUrl: string) => updateMe({ avatarUrl }),
    onSuccess: (updatedUser) => {
      updateUser(updatedUser)
    },
    onError: (err: any) => {
      Alert.alert(t('common.error'), err.response?.data?.error || err.message || t('newPost.alerts.uploadFailed'))
    },
  })

  const updatePassword = useMutation({
    mutationFn: () => changePassword(currentPassword, newPassword),
    onSuccess: () => {
      setPasswordError(null)
      setPasswordSuccess(true)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    },
    onError: (err: any) => {
      setPasswordSuccess(false)
      setPasswordError(err.response?.data?.error || t('profile.passwordChangeFailed'))
    },
  })

  function handlePasswordSubmit() {
    setPasswordSuccess(false)
    if (newPassword !== confirmPassword) {
      setPasswordError(t('profile.passwordMismatch'))
      return
    }
    setPasswordError(null)
    updatePassword.mutate()
  }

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

  // Permanent, cascading account deletion (DELETE /api/auth/me) — the in-app
  // deletion path App Store guideline 5.1.1(v) requires. Deliberately behind a
  // type-to-confirm step, since nothing here can be undone.
  const removeAccount = useMutation({
    mutationFn: deleteAccount,
    onSuccess: async () => {
      setDeleteModalVisible(false)
      await logout()
    },
    onError: (err: any) => {
      // A server too old to advertise features 404s here (before 0.6.3).
      if (isNotFoundError(err)) {
        setDeleteError(t('profile.featureUnavailable'))
        return
      }
      setDeleteError(err.response?.data?.error || err.message || t('common.tryAgain'))
    },
  })

  // Self-service data export (GET /api/auth/me/export). Streamed straight to
  // a cache file by the native downloader rather than through axios — a whole
  // family's photos would not fit in JS memory — then handed to the system
  // share sheet so the member can save it to Files/Drive or send it on.
  const exportData = useMutation({
    mutationFn: async () => {
      const { url, headers } = await getMyExportRequest()
      const destination = new File(Paths.cache, `famlin-my-export-${new Date().toISOString().slice(0, 10)}.zip`)
      if (destination.exists) destination.delete()
      const file = await File.downloadFileAsync(url, destination, { headers, idempotent: true })
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(file.uri, { mimeType: 'application/zip', UTI: 'public.zip-archive' })
      }
    },
    onError: (err: any) => {
      // The native downloader reports the HTTP status in its message ("…
      // response has status: 404"); a 404 is a server too old to advertise
      // features (before 0.8.0). Matched on the status phrase, not any "404"
      // that might appear elsewhere in the message.
      const message = String(err?.message ?? '')
      if (isNotFoundError(err) || /(status:?|HTTP) 404\b/.test(message)) {
        Alert.alert(t('common.error'), t('profile.featureUnavailable'))
        return
      }
      const rateLimited = message.includes('429')
      Alert.alert(t('common.error'), rateLimited ? t('profile.exportRateLimited') : t('profile.exportFailed'))
    },
  })

  function openDeleteModal() {
    setDeleteConfirmation('')
    setDeleteError(null)
    setDeleteModalVisible(true)
  }

  // emailKey is omitted for push-only types (stories never email).
  const notificationTypes: {
    labelKey: string
    pushKey: keyof NotificationPrefs
    emailKey?: keyof NotificationPrefs
  }[] = [
    { labelKey: 'profile.notifyNewPost', pushKey: 'pushOnNewPost', emailKey: 'emailOnNewPost' },
    { labelKey: 'profile.notifyNewComment', pushKey: 'pushOnNewComment', emailKey: 'emailOnNewComment' },
    { labelKey: 'profile.notifyNewLike', pushKey: 'pushOnNewLike', emailKey: 'emailOnNewLike' },
    ...(directMessagesSupport === 'supported'
      ? [{ labelKey: 'profile.notifyDirectMessage', pushKey: 'pushOnChitchat' as const }]
      : []),
    { labelKey: 'profile.notifyNewStory', pushKey: 'pushOnStory' },
    { labelKey: 'profile.notifyGiftList', pushKey: 'pushOnGiftList' },
  ]

  async function handleLanguageChange(lang: SupportedLanguage) {
    await i18nInstance.changeLanguage(lang)
    await setLanguage(lang)
    setLanguageModalVisible(false)
  }

  return (
    <SafeAreaView style={styles.container} edges={tabScreenEdges()}>
      {styledBar && <TabTitleBar title={t('profile.title')} icon="user" />}
      <KeyboardAwareScrollView contentContainerStyle={styles.content}>
        {!styledBar && (
          <View style={styles.header}>
            <Text style={styles.headerTitle}>{t('profile.title')}</Text>
          </View>
        )}

        <Surface variant="section" style={styles.profileCard}>
          <TouchableOpacity
            style={styles.avatarWrapper}
            onPress={pickAvatar}
            disabled={avatarUploading}
            accessibilityLabel={t('profile.changePhoto')}
          >
            <Avatar name={user?.name || '?'} avatarUrl={user?.avatarUrl} size={80} />
            <View style={styles.avatarEditBadge}>
              {avatarUploading ? (
                <ActivityIndicator size="small" color={colors.white} />
              ) : (
                <Icon name="camera" size={14} color={colors.white} />
              )}
            </View>
          </TouchableOpacity>
          <Text style={styles.name}>{user?.name}</Text>
          <Text style={styles.email}>{user?.email}</Text>
          {user?.isAdmin && (
            <View style={styles.adminBadge}>
              <Text style={styles.adminBadgeText}>{t('profile.adminBadge')}</Text>
            </View>
          )}
        </Surface>

        {giftLists.length > 0 && (
          <Surface variant="section" style={styles.section}>
            <Text style={styles.sectionTitle}>{t('profile.myGiftLists')}</Text>
            {giftLists.map((post) => (
              <TouchableOpacity
                key={post.id}
                style={styles.giftListRow}
                onPress={() => navigation.navigate('GiftList', { postId: post.id })}
              >
                <Icon name="gift" size={18} color={colors.primary} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.settingLabel}>{post.giftList?.title}</Text>
                  <Text style={styles.settingDescription}>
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

        {(showPush || showEmail) && (
          <Surface variant="section" style={styles.section}>
            <Text style={styles.sectionTitle}>{t('profile.notifications')}</Text>

            <View style={styles.notificationHeaderRow}>
              <View style={{ flex: 1 }} />
              {showPush && <Text style={styles.notificationColumnLabel}>{t('profile.push')}</Text>}
              {showEmail && <Text style={styles.notificationColumnLabel}>{t('profile.email')}</Text>}
            </View>

            {notificationTypes
              .filter(({ emailKey }) => showPush || emailKey)
              .map(({ labelKey, pushKey, emailKey }) => (
                <View key={labelKey} style={styles.notificationRow}>
                  <Text style={[styles.settingLabel, styles.notificationLabel]}>{t(labelKey)}</Text>
                  {showPush && (
                    <Switch
                      value={user?.[pushKey]}
                      accessibilityLabel={t(labelKey)}
                      onValueChange={(value) => updatePrefs.mutate({ [pushKey]: value })}
                      trackColor={{ false: colors.border, true: colors.primary }}
                      thumbColor={colors.white}
                    />
                  )}
                  {showEmail && !emailKey && <View style={styles.pushOnlySpacer} />}
                  {showEmail && emailKey && (
                    <Switch
                      value={user?.[emailKey]}
                      accessibilityLabel={`${t(labelKey)} ${t('profile.email')}`}
                      onValueChange={(value) => updatePrefs.mutate({ [emailKey]: value })}
                      trackColor={{ false: colors.border, true: colors.primary }}
                      thumbColor={colors.white}
                    />
                  )}
                </View>
              ))}
          </Surface>
        )}

        {showDevices && (
          <Surface variant="section" style={styles.section}>
            <Text style={styles.sectionTitle}>{t('profile.devices.title')}</Text>
            <Text style={styles.settingDescription}>{t('profile.devices.description')}</Text>
            {devicesLoading ? (
              <ActivityIndicator color={colors.primary} style={styles.deviceLoading} />
            ) : devices.length === 0 ? (
              <Text style={[styles.settingDescription, styles.deviceEmpty]}>{t('profile.devices.empty')}</Text>
            ) : (
              devices.map((device) => (
                <View key={device.installId} style={styles.deviceCard}>
                  {(
                    [
                      ['installId', device.installId],
                      ['platform', device.platform],
                      ['osVersion', device.osVersion],
                      ['appVersion', device.appVersion],
                      ['appBuild', device.appBuild],
                      ['pushPermission', t(`profile.devices.permissions.${device.pushPermission}`)],
                    ] as const
                  ).map(([field, value]) => (
                    <View key={field} style={styles.deviceField}>
                      <Text style={styles.deviceFieldLabel}>{t(`profile.devices.fields.${field}`)}</Text>
                      <Text selectable style={styles.deviceFieldValue}>
                        {value}
                      </Text>
                    </View>
                  ))}
                </View>
              ))
            )}
          </Surface>
        )}

        <AppearanceSection />

        <Surface variant="section" style={styles.section}>
          <Text style={styles.sectionTitle}>{t('profile.settings')}</Text>

          <View style={styles.settingItem}>
            <View>
              <Text style={styles.settingLabel}>{t('profile.language')}</Text>
              <Text style={styles.settingDescription}>{t('profile.languageDescription')}</Text>
            </View>
            <TouchableOpacity onPress={() => setLanguageModalVisible(true)}>
              <Text style={styles.languageValue}>
                {t(`profile.languages.${i18nInstance.language as SupportedLanguage}`)}
              </Text>
            </TouchableOpacity>
          </View>
        </Surface>

        {user?.hasPassword && (
          <Surface variant="section" style={styles.section}>
            <Text style={styles.sectionTitle}>{t('profile.security')}</Text>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t('profile.currentPassword')}</Text>
              <TextInput
                style={styles.input}
                value={currentPassword}
                onChangeText={setCurrentPassword}
                secureTextEntry
                textContentType="password"
                autoCapitalize="none"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t('profile.newPassword')}</Text>
              <TextInput
                style={styles.input}
                value={newPassword}
                onChangeText={setNewPassword}
                secureTextEntry
                textContentType="newPassword"
                autoCapitalize="none"
              />
            </View>

            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>{t('profile.confirmPassword')}</Text>
              <TextInput
                style={styles.input}
                value={confirmPassword}
                onChangeText={setConfirmPassword}
                secureTextEntry
                textContentType="newPassword"
                autoCapitalize="none"
              />
            </View>

            {passwordError && <Text style={styles.passwordError}>{passwordError}</Text>}
            {passwordSuccess && <Text style={styles.passwordSuccess}>{t('profile.passwordChanged')}</Text>}

            <TouchableOpacity
              style={[styles.passwordButton, updatePassword.isPending && styles.passwordButtonDisabled]}
              onPress={handlePasswordSubmit}
              disabled={updatePassword.isPending || !currentPassword || !newPassword || !confirmPassword}
            >
              <Text style={styles.passwordButtonText}>
                {updatePassword.isPending ? t('common.loading') : t('profile.changePassword')}
              </Text>
            </TouchableOpacity>
          </Surface>
        )}

        {showExport && (
          <Surface variant="section" style={styles.section}>
            <Text style={styles.sectionTitle}>{t('profile.yourData')}</Text>
            <Text style={styles.exportDescription}>{t('profile.exportDescription')}</Text>
            <TouchableOpacity
              style={[styles.exportButton, exportData.isPending && styles.exportButtonDisabled]}
              onPress={() => exportData.mutate()}
              disabled={exportData.isPending}
              accessibilityRole="button"
            >
              {exportData.isPending ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Icon name="download" size={16} color={colors.primary} />
              )}
              <Text style={styles.exportButtonText}>
                {exportData.isPending ? t('profile.exportPreparing') : t('profile.exportButton')}
              </Text>
            </TouchableOpacity>
          </Surface>
        )}

        <CalendarFeedSection />

        <Surface variant="section" style={styles.section}>
          <Text style={styles.sectionTitle}>{t('profile.server')}</Text>
          <View style={styles.serverInfo}>
            <View style={[styles.serverIcon, { backgroundColor: colors.primaryDark }]}>
              <Icon name="server" size={18} color={colors.white} />
            </View>
            <View style={styles.serverInfoText}>
              <Text style={styles.serverLabel}>{t('profile.connectedTo')}</Text>
              <Text style={styles.serverUrl} numberOfLines={1} ellipsizeMode="middle">
                {serverUrl || t('common.unknown')}
              </Text>
              {serverInfo?.version && (
                <Text style={styles.serverVersion}>{t('profile.serverVersion', { version: serverInfo.version })}</Text>
              )}
            </View>
          </View>
        </Surface>

        <Surface variant="section" style={styles.section}>
          <Text style={styles.sectionTitle}>{t('profile.app')}</Text>
          {/* Long-pressing the version row switches the hidden feed scroll
              diagnostics on and off (issue #357) — for testers, so there is
              deliberately no visible control until it is on. */}
          <TouchableOpacity
            style={styles.appInfo}
            activeOpacity={1}
            delayLongPress={1000}
            onLongPress={() => setScrollDiagnostics(!scrollDiagnostics)}
            testID="app-version-row"
          >
            <Logo size={40} />
            <View style={styles.appInfoText}>
              <Text style={styles.appName}>{t('common.appName')}</Text>
              <Text style={styles.appVersion}>
                {t('profile.version', { version: Constants.expoConfig?.version ?? t('common.unknown') })}
              </Text>
              {scrollDiagnostics && <Text style={styles.appVersion}>{t('scrollDiagnostics.enabled')}</Text>}
            </View>
          </TouchableOpacity>
        </Surface>

        <Surface variant="section" style={styles.section}>
          <Text style={styles.sectionTitle}>{t('profile.advanced')}</Text>
          {/* Feed scroll diagnostics (issue #357): a visible, explained
              setting in every build rather than a hidden tester gesture. */}
          <View style={styles.settingItem}>
            <View style={styles.settingTextWrap}>
              <Text style={styles.settingLabel}>{t('scrollDiagnostics.settingLabel')}</Text>
              <Text style={styles.settingDescription}>{t('scrollDiagnostics.settingDescription')}</Text>
            </View>
            <Switch
              testID="scroll-diagnostics-switch"
              accessibilityLabel={t('scrollDiagnostics.settingLabel')}
              value={scrollDiagnostics}
              onValueChange={setScrollDiagnostics}
              trackColor={{ false: colors.border, true: colors.primary }}
              thumbColor={colors.white}
            />
          </View>
        </Surface>

        <TouchableOpacity style={styles.logoutButton} onPress={logout}>
          <Text style={styles.logoutButtonText}>{t('profile.logout')}</Text>
        </TouchableOpacity>

        {showAccountDeletion && (
          <View style={styles.dangerSection}>
            <Text style={styles.sectionTitle}>{t('profile.dangerZone')}</Text>
            <Text style={styles.dangerDescription}>{t('profile.deleteAccountDescription')}</Text>
            <TouchableOpacity style={styles.deleteAccountButton} onPress={openDeleteModal}>
              <Icon name="trash" size={16} color={colors.danger} />
              <Text style={styles.deleteAccountButtonText}>{t('profile.deleteAccount')}</Text>
            </TouchableOpacity>
          </View>
        )}

        <DeleteAccountModal
          visible={deleteModalVisible}
          confirmation={deleteConfirmation}
          onChangeConfirmation={setDeleteConfirmation}
          error={deleteError}
          deleting={removeAccount.isPending}
          onCancel={() => setDeleteModalVisible(false)}
          onConfirm={() => {
            setDeleteError(null)
            removeAccount.mutate()
          }}
        />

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

interface LanguagePickerModalProps {
  visible: boolean
  onClose: () => void
  selectedLanguage: SupportedLanguage
  onSelect: (lang: SupportedLanguage) => void
}

function LanguagePickerModal({ visible, onClose, selectedLanguage, onSelect }: LanguagePickerModalProps) {
  const { t } = useTranslation()

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={modalStyles.overlay}>
        <View style={modalStyles.sheet}>
          <View style={modalStyles.handle} />
          <Text style={modalStyles.title}>{t('profile.language')}</Text>
          {SUPPORTED_LANGUAGES.map((lang) => (
            <TouchableOpacity
              key={lang}
              style={[modalStyles.option, selectedLanguage === lang && modalStyles.optionSelected]}
              onPress={() => onSelect(lang)}
            >
              <Text style={[modalStyles.optionText, selectedLanguage === lang && modalStyles.optionTextSelected]}>
                {t(`profile.languages.${lang}`)}
              </Text>
              {selectedLanguage === lang && <View style={modalStyles.checkmark} />}
            </TouchableOpacity>
          ))}
          <TouchableOpacity style={modalStyles.closeButton} onPress={onClose}>
            <Text style={modalStyles.closeButtonText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  )
}

interface DeleteAccountModalProps {
  visible: boolean
  confirmation: string
  onChangeConfirmation: (value: string) => void
  error: string | null
  deleting: boolean
  onCancel: () => void
  onConfirm: () => void
}

// Type-to-confirm rather than a plain yes/no: deletion is immediate and
// permanent (the server hard-deletes the account and cascades to every post,
// comment, reaction and photo it owns), so an accidental tap must not be
// enough. Guideline 5.1.1(v) allows confirmation steps like this — what it
// forbids is making the user leave the app to finish.
function DeleteAccountModal({
  visible,
  confirmation,
  onChangeConfirmation,
  error,
  deleting,
  onCancel,
  onConfirm,
}: DeleteAccountModalProps) {
  const { t } = useTranslation()
  const requiredWord = t('profile.deleteAccountConfirmWord')
  const canConfirm = confirmation.trim().toUpperCase() === requiredWord.toUpperCase() && !deleting

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onCancel}>
      <KeyboardAvoidingView style={modalStyles.overlay} behavior="padding">
        <ScrollView
          style={{ flexGrow: 0 }}
          contentContainerStyle={modalStyles.sheet}
          keyboardShouldPersistTaps="handled"
        >
          <View style={modalStyles.handle} />
          <Text style={modalStyles.title}>{t('profile.deleteAccount')}</Text>
          <Text style={modalStyles.body}>{t('profile.deleteAccountWarning')}</Text>
          <Text style={modalStyles.body}>{t('profile.deleteAccountConfirmPrompt', { word: requiredWord })}</Text>

          <TextInput
            style={modalStyles.confirmInput}
            value={confirmation}
            onChangeText={onChangeConfirmation}
            placeholder={requiredWord}
            placeholderTextColor={colors.textMuted}
            autoCapitalize="characters"
            autoCorrect={false}
          />

          {error && <Text style={modalStyles.error}>{error}</Text>}

          <TouchableOpacity
            style={[modalStyles.confirmButton, !canConfirm && modalStyles.confirmButtonDisabled]}
            onPress={onConfirm}
            disabled={!canConfirm}
          >
            {deleting ? (
              <ActivityIndicator color={colors.white} />
            ) : (
              <Text style={modalStyles.confirmButtonText}>{t('profile.deleteAccountConfirm')}</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity style={modalStyles.closeButton} onPress={onCancel} disabled={deleting}>
            <Text style={modalStyles.closeButtonText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  )
}

const modalStyles = StyleSheet.create({
  body: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textBody,
    marginBottom: 12,
  },
  confirmInput: {
    height: 48,
    borderRadius: radii.input,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textTitle,
    marginBottom: 12,
  },
  error: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.danger,
    marginBottom: 12,
  },
  confirmButton: {
    backgroundColor: colors.danger,
    paddingVertical: 16,
    borderRadius: radii.pill,
    alignItems: 'center',
  },
  confirmButtonDisabled: {
    opacity: 0.5,
  },
  confirmButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: colors.white,
  },
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    justifyContent: 'flex-end',
  },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xxxl,
    borderTopRightRadius: radii.xxxl,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 40,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: 16,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: colors.textTitle,
    marginBottom: 16,
    textAlign: 'center',
  },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: radii.input,
    marginBottom: 8,
  },
  optionSelected: {
    backgroundColor: colors.bg,
  },
  optionText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textTitle,
  },
  optionTextSelected: {
    fontFamily: fonts.bold,
    color: colors.primary,
  },
  checkmark: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.primary,
  },
  closeButton: {
    marginTop: 8,
    paddingVertical: 14,
    alignItems: 'center',
  },
  closeButtonText: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textMuted,
  },
})

// Social draws the page like its feed: full-width white blocks on the page
// colour (`feedGap`), the title and profile card being blocks too.
const social = uiStyle.current === 'social'
// Glossy and Famlin 95 give every tab the bar their feed has (TabTitleBar).
const styledBar = uiStyle.current === 'glossy' || uiStyle.current === 'bevel'

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: social ? colors.feedGap : colors.bg,
  },
  content: social ? { paddingBottom: 40 } : { padding: 16, paddingBottom: 40 },
  header: social
    ? { backgroundColor: colors.surface, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, marginBottom: 8 }
    : {
        paddingTop: 4,
        paddingBottom: 16,
      },
  headerTitle: {
    fontFamily: fonts.black,
    fontSize: 27,
    color: colors.primary,
  },
  profileCard: social
    ? {
        backgroundColor: colors.surface,
        borderRadius: radii.feedBlock,
        padding: 24,
        alignItems: 'center',
        marginBottom: 8,
      }
    : {
        backgroundColor: colors.surface,
        borderRadius: radii.xl,
        padding: 24,
        alignItems: 'center',
        ...elevation.raised,
        marginBottom: 20,
      },
  avatarWrapper: {
    marginBottom: 14,
  },
  avatarEditBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.primary,
    borderWidth: 2,
    borderColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    fontFamily: fonts.extrabold,
    fontSize: 22,
    color: colors.textTitle,
  },
  email: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textMuted,
    marginTop: 4,
  },
  adminBadge: {
    marginTop: 12,
    backgroundColor: colors.milestone,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: radii.pill,
  },
  adminBadgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: colors.white,
  },
  section: profileSectionStyles.section,
  giftListRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  sectionTitle: profileSectionStyles.sectionTitle,
  deviceLoading: {
    marginTop: 12,
    alignSelf: 'flex-start',
  },
  deviceEmpty: {
    marginTop: 12,
  },
  deviceCard: {
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  deviceField: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
    paddingVertical: 4,
  },
  deviceFieldLabel: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.textMuted,
  },
  deviceFieldValue: {
    flex: 1,
    textAlign: 'right',
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textTitle,
  },
  settingItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  settingTextWrap: {
    flex: 1,
    marginRight: 12,
  },
  settingItemBorder: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    marginTop: 12,
    paddingTop: 18,
  },
  notificationHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 6,
  },
  notificationColumnLabel: {
    width: 56,
    textAlign: 'center',
    fontFamily: fonts.bold,
    fontSize: 12,
    color: colors.textMuted,
    textTransform: 'uppercase',
  },
  notificationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 8,
  },
  notificationLabel: {
    flex: 1,
  },
  // Holds the email column open on a push-only row (a Switch's footprint),
  // so its push toggle still lines up under the Push header.
  pushOnlySpacer: {
    width: 51,
  },
  languageValue: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.primary,
  },
  inputGroup: {
    marginBottom: 14,
  },
  inputLabel: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.textTitle,
    marginBottom: 6,
  },
  input: {
    width: '100%',
    height: 46,
    borderRadius: radii.input,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textTitle,
  },
  passwordError: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.accent,
    marginBottom: 10,
  },
  passwordSuccess: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.primary,
    marginBottom: 10,
  },
  passwordButton: {
    backgroundColor: colors.primary,
    paddingVertical: 16,
    borderRadius: radii.pill,
    alignItems: 'center',
  },
  passwordButtonDisabled: {
    opacity: 0.6,
  },
  passwordButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: colors.white,
  },
  settingLabel: {
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textTitle,
  },
  settingDescription: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 2,
  },
  serverInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  serverIcon: {
    width: 40,
    height: 40,
    borderRadius: radii.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  serverInfoText: {
    gap: 2,
    flex: 1,
  },
  serverLabel: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
  },
  serverUrl: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.textTitle,
  },
  serverVersion: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
  },
  appInfo: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  appInfoText: {
    gap: 2,
  },
  appName: {
    fontFamily: fonts.extrabold,
    fontSize: 18,
    color: colors.textTitle,
  },
  appVersion: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
  },
  exportDescription: profileSectionStyles.sectionDescription,
  exportButton: profileSectionStyles.outlineButton,
  exportButtonDisabled: {
    opacity: 0.6,
  },
  exportButtonText: profileSectionStyles.outlineButtonText,
  dangerSection: {
    marginTop: 28,
    padding: 18,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.danger,
    backgroundColor: colors.dangerBg,
    gap: 10,
  },
  dangerDescription: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 19,
    color: colors.textBody,
  },
  deleteAccountButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.danger,
    backgroundColor: colors.surface,
  },
  deleteAccountButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: colors.danger,
  },
  logoutButton: {
    backgroundColor: colors.primary,
    paddingVertical: 16,
    borderRadius: radii.pill,
    alignItems: 'center',
    marginTop: 8,
  },
  logoutButtonText: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: colors.white,
  },
})
