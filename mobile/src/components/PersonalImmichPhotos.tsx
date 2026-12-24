import React, { useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'
import type { PersonalImmichPhoto } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { PersonalImmichBrowser } from '@/components/PersonalImmichBrowser'
import { useServerLimits } from '@/hooks/useServerInfo'
import { useSharePersonalImmich } from '@/hooks/usePersonalImmich'
import { personalImmichErrorMessage, personalViewerParams } from '@/utils/personalImmich'

/** The Photos tab's "My Immich" side: browse, view, and share into a post.
 * The share actions sit above the grid, clear of the new-post button. */
export function PersonalImmichPhotos({ canShare, bottomInset }: { canShare: boolean; bottomInset: number }) {
  const { t } = useTranslation()
  const navigation = useNavigation<any>()
  const { maxAttachments, maxVideoDurationSeconds } = useServerLimits()
  const share = useSharePersonalImmich()
  const [selected, setSelected] = useState<PersonalImmichPhoto[]>([])
  const [sharing, setSharing] = useState(false)

  async function shareSelected() {
    if (sharing || selected.length === 0) return
    setSharing(true)
    try {
      // A fresh post: nothing is attached yet.
      const items = await share(selected)
      setSelected([])
      // The composer owns the uploaded URLs from here, so a failed post is
      // retried without sharing again.
      navigation.navigate('NewPost', { attachedUrls: items.map((item) => item.url) })
    } catch (error) {
      Alert.alert(t('common.error'), personalImmichErrorMessage(error, t, maxVideoDurationSeconds))
    } finally {
      setSharing(false)
    }
  }

  return (
    <View style={styles.container}>
      {canShare && selected.length > 0 && (
        <View style={styles.bar}>
          <TouchableOpacity onPress={() => setSelected([])} disabled={sharing} accessibilityRole="button">
            <Text style={styles.clear}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.share, sharing && styles.disabled]}
            onPress={shareSelected}
            disabled={sharing}
            accessibilityRole="button"
          >
            {sharing && <ActivityIndicator size="small" color={colors.white} />}
            <Text style={styles.shareText}>
              {sharing ? t('myImmich.preparing') : t('myImmich.shareCount', { count: selected.length })}
            </Text>
          </TouchableOpacity>
        </View>
      )}
      <PersonalImmichBrowser
        bottomInset={bottomInset}
        selected={selected}
        onChange={setSelected}
        max={maxAttachments}
        onOpen={(photos, photo) => navigation.navigate('ImageViewer', personalViewerParams(photos, photo))}
      />
    </View>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    backgroundColor: colors.surface,
  },
  clear: { fontFamily: fonts.semibold, fontSize: 15, color: colors.textMuted },
  share: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 20,
    paddingVertical: 11,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  },
  shareText: { fontFamily: fonts.extrabold, fontSize: 15, color: colors.white },
  disabled: { opacity: 0.6 },
})
