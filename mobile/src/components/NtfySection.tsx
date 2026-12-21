import React, { useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  Linking,
  Share,
  TextInput,
} from 'react-native'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as Crypto from 'expo-crypto'
import {
  fetchNtfyConfig,
  NTFY_TOPIC_PATTERN,
  ntfySubscribeLink,
  ntfyTopicFromBytes,
  ntfyServerHost,
  ntfyTopicUrl,
  sendNtfyTest,
  updateMe,
} from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { Icon } from '@/components/Icon'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'
import { useAuthStore } from '@/stores/authStore'
import { profileSectionStyles } from '@/components/profileSectionStyles'
import { Surface } from '@/components/style/Surface'
import { fonts } from '../constants/fonts'

export const NTFY_CONFIG_QUERY_KEY = ['ntfy-config'] as const

const randomTopic = () => ntfyTopicFromBytes(Crypto.getRandomBytes(20))

// ntfy (server feature `ntfyNotifications`), under the notification toggles
// it follows: the member picks a topic on the admin's ntfy server and
// subscribes to it in the ntfy app. Mirrors web's NtfySection.
export function NtfySection() {
  const { t } = useTranslation()
  const { user, updateUser } = useAuthStore()
  const supported = useServerFeatureSupport('ntfyNotifications') === 'supported'
  const [draft, setDraft] = useState<string | null>(null)

  const { data: config } = useQuery({ queryKey: NTFY_CONFIG_QUERY_KEY, queryFn: fetchNtfyConfig, enabled: supported })

  const saveTopic = useMutation({
    mutationFn: (ntfyTopic: string | null) => updateMe({ ntfyTopic }),
    onSuccess: (user) => {
      updateUser(user)
      setDraft(null)
    },
    onError: () => Alert.alert(t('common.error'), t('profile.ntfy.saveFailed')),
  })

  const test = useMutation({
    mutationFn: sendNtfyTest,
    onSuccess: () => Alert.alert(t('profile.ntfy.title'), t('profile.ntfy.testSent')),
    // The server's message is already translated (Accept-Language).
    onError: (err: any) => Alert.alert(t('common.error'), err?.response?.data?.error || t('profile.ntfy.testFailed')),
  })

  if (!supported || !config?.enabled || !config.serverUrl) return null

  const serverUrl = config.serverUrl
  const topic = user?.ntfyTopic ?? null
  const draftValid = draft !== null && NTFY_TOPIC_PATTERN.test(draft.trim())

  const openInApp = async (link: string) => {
    try {
      await Linking.openURL(link)
    } catch {
      Alert.alert(t('profile.ntfy.openFailedTitle'), t('profile.ntfy.openFailedMessage'))
    }
  }

  return (
    <Surface variant="section" style={styles.section}>
      <Text style={styles.sectionTitle}>{t('profile.ntfy.title')}</Text>
      <Text style={styles.description}>{t('profile.ntfy.description', { host: ntfyServerHost(serverUrl) })}</Text>

      {draft !== null ? (
        <View style={styles.block}>
          <Text style={styles.label}>{t('profile.ntfy.topicLabel')}</Text>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={64}
            accessibilityLabel={t('profile.ntfy.topicLabel')}
          />
          <Text style={styles.help}>{t('profile.ntfy.topicHint')}</Text>
          <TouchableOpacity
            style={styles.outlineButton}
            onPress={() => setDraft(randomTopic())}
            accessibilityRole="button"
          >
            <Icon name="refresh-cw" size={16} color={colors.primary} />
            <Text style={styles.outlineButtonText}>{t('profile.ntfy.randomTopic')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.primaryButton, (!draftValid || saveTopic.isPending) && styles.disabled]}
            onPress={() => draft !== null && saveTopic.mutate(draft.trim())}
            disabled={!draftValid || saveTopic.isPending}
            accessibilityRole="button"
          >
            {saveTopic.isPending && <ActivityIndicator size="small" color={colors.white} />}
            <Text style={styles.primaryButtonText}>{t('profile.ntfy.save')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.plainButton} onPress={() => setDraft(null)} accessibilityRole="button">
            <Text style={styles.outlineButtonText}>{t('common.cancel')}</Text>
          </TouchableOpacity>
        </View>
      ) : topic ? (
        <View style={styles.block}>
          <Text style={styles.label}>{t('profile.ntfy.subscribeTo')}</Text>
          <Text style={styles.url} selectable testID="ntfy-topic-url">
            {ntfyTopicUrl(serverUrl, topic)}
          </Text>
          {(() => {
            const link = ntfySubscribeLink(serverUrl, topic)
            return link ? (
              <TouchableOpacity
                style={styles.primaryButton}
                onPress={() => void openInApp(link)}
                accessibilityRole="button"
              >
                <Icon name="bell" size={16} color={colors.white} />
                <Text style={styles.primaryButtonText}>{t('profile.ntfy.openInApp')}</Text>
              </TouchableOpacity>
            ) : null
          })()}
          <TouchableOpacity
            style={styles.outlineButton}
            onPress={() => void Share.share({ message: ntfyTopicUrl(serverUrl, topic) }).catch(() => {})}
            accessibilityRole="button"
          >
            <Icon name="copy" size={16} color={colors.primary} />
            <Text style={styles.outlineButtonText}>{t('profile.calendarFeed.copy')}</Text>
          </TouchableOpacity>
          <Text style={styles.help}>{t('profile.ntfy.subscribeHint')}</Text>
          <TouchableOpacity
            style={[styles.outlineButton, test.isPending && styles.disabled]}
            onPress={() => test.mutate()}
            disabled={test.isPending}
            accessibilityRole="button"
          >
            {test.isPending && <ActivityIndicator size="small" color={colors.primary} />}
            <Text style={styles.outlineButtonText}>{t('profile.ntfy.sendTest')}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.plainButton} onPress={() => setDraft(topic)} accessibilityRole="button">
            <Text style={styles.outlineButtonText}>{t('profile.ntfy.changeTopic')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.plainButton, saveTopic.isPending && styles.disabled]}
            onPress={() => saveTopic.mutate(null)}
            disabled={saveTopic.isPending}
            accessibilityRole="button"
          >
            <Text style={styles.dangerButtonText}>{t('profile.ntfy.turnOff')}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <TouchableOpacity
          style={styles.outlineButton}
          onPress={() => setDraft(randomTopic())}
          accessibilityRole="button"
        >
          <Icon name="bell" size={16} color={colors.primary} />
          <Text style={styles.outlineButtonText}>{t('profile.ntfy.setUp')}</Text>
        </TouchableOpacity>
      )}
    </Surface>
  )
}

const styles = StyleSheet.create({
  section: profileSectionStyles.section,
  sectionTitle: profileSectionStyles.sectionTitle,
  description: profileSectionStyles.sectionDescription,
  block: profileSectionStyles.block,
  url: profileSectionStyles.url,
  help: profileSectionStyles.help,
  primaryButton: profileSectionStyles.primaryButton,
  primaryButtonText: profileSectionStyles.primaryButtonText,
  outlineButton: profileSectionStyles.outlineButton,
  outlineButtonText: profileSectionStyles.outlineButtonText,
  dangerButtonText: profileSectionStyles.dangerButtonText,
  disabled: profileSectionStyles.disabled,
  label: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.textTitle,
  },
  input: {
    ...profileSectionStyles.url,
    fontSize: 14,
    paddingVertical: 10,
  },
  plainButton: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
  },
})
