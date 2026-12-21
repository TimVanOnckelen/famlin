import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, Alert } from 'react-native'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Icon } from '@/components/Icon'
import { useAuthStore } from '@/stores/authStore'
import { entryUploadProgress, useOutboxStore, type OutboxEntry } from '@/stores/outboxStore'

// Above the feed while posts wait to be shared (stores/outboxStore.ts),
// whether written offline or posted while their photos were still
// uploading: how many are waiting, a "send now", each waiting post with its
// upload progress and a way to cancel it, and each post the server refused,
// with its reason and a way to retry (with or without the photos it refused)
// or discard it.
export function OutboxBanner() {
  const { t } = useTranslation()
  const serverUrl = useAuthStore((s) => s.serverUrl)
  const userId = useAuthStore((s) => s.user?.id)
  const entries = useOutboxStore((s) => s.entries)
  const sending = useOutboxStore((s) => s.sending)
  const { drain, discard, retry, retryWithoutFailedFiles } = useOutboxStore.getState()

  if (!serverUrl || !userId) return null
  const mine = entries.filter((entry) => entry.serverUrl === serverUrl && entry.userId === userId)
  const pending = mine.filter((entry) => entry.status === 'pending')
  const failed = mine.filter((entry) => entry.status === 'failed')
  if (mine.length === 0) return null

  const sendNow = () => void drain({ serverUrl, userId }).catch(() => {})
  const excerpt = (entry: OutboxEntry) =>
    entry.payload.content ? `“${entry.payload.content.slice(0, 80)}”` : t('outbox.untitled')
  const confirmCancel = (entry: OutboxEntry) =>
    Alert.alert(t('outbox.cancelTitle'), t('outbox.cancelMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('outbox.cancelConfirm'), style: 'destructive', onPress: () => discard(entry.id) },
    ])

  return (
    <View style={styles.banner} accessibilityRole="summary" testID="outbox-banner">
      {pending.length > 0 && (
        <View style={styles.row}>
          <Icon name="upload-cloud" size={20} color={colors.primary} />
          <Text style={styles.message}>{t('outbox.pending', { count: pending.length })}</Text>
          {sending ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <TouchableOpacity onPress={sendNow} accessibilityRole="button" hitSlop={8}>
              <Text style={styles.action}>{t('outbox.sendNow')}</Text>
            </TouchableOpacity>
          )}
        </View>
      )}
      {pending.map((entry) => {
        const { done, total } = entryUploadProgress(entry)
        return (
          <View key={entry.id} style={styles.entry} testID="outbox-pending-entry">
            <Text style={styles.message} numberOfLines={2}>
              {excerpt(entry)}
              {total > 0 ? `\n${t('outbox.progress', { done, total })}` : ''}
            </Text>
            <TouchableOpacity onPress={() => confirmCancel(entry)} accessibilityRole="button" hitSlop={8}>
              <Text style={[styles.action, styles.discard]}>{t('outbox.cancel')}</Text>
            </TouchableOpacity>
          </View>
        )
      })}
      {failed.map((entry) => (
        <View key={entry.id} style={styles.failed}>
          <View style={styles.row}>
            <Icon name="alert-triangle" size={20} color={colors.danger} />
            <Text style={styles.message}>
              {t('outbox.failed', { error: entry.error ?? '' })}
              {entry.payload.content ? `\n“${entry.payload.content.slice(0, 80)}”` : ''}
            </Text>
          </View>
          <View style={styles.actions}>
            <TouchableOpacity
              onPress={() => {
                retry(entry.id)
                sendNow()
              }}
              accessibilityRole="button"
              hitSlop={8}
            >
              <Text style={styles.action}>{t('outbox.retry')}</Text>
            </TouchableOpacity>
            {entry.files.some((file) => file.failed) && (
              <TouchableOpacity
                onPress={() => {
                  retryWithoutFailedFiles(entry.id)
                  sendNow()
                }}
                accessibilityRole="button"
                hitSlop={8}
              >
                <Text style={styles.action}>{t('outbox.retryWithoutFailed')}</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => discard(entry.id)} accessibilityRole="button" hitSlop={8}>
              <Text style={[styles.action, styles.discard]}>{t('outbox.discard')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      ))}
    </View>
  )
}

const styles = StyleSheet.create({
  banner: {
    gap: 10,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radii.card,
    padding: 14,
    marginBottom: 10,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  failed: {
    gap: 6,
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingLeft: 30,
  },
  message: {
    flex: 1,
    fontFamily: fonts.regular,
    color: colors.textBody,
  },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 18,
  },
  action: {
    fontFamily: fonts.bold,
    color: colors.primary,
  },
  discard: {
    color: colors.danger,
  },
})
