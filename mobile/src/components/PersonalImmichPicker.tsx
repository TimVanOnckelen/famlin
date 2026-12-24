import React, { useEffect, useState } from 'react'
import { ActivityIndicator, Alert, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useTranslation } from 'react-i18next'
import type { PersonalImmichPhoto, PersonalImmichShare } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'
import { PersonalImmichBrowser } from '@/components/PersonalImmichBrowser'
import { useServerLimits } from '@/hooks/useServerInfo'
import { useSharePersonalImmich } from '@/hooks/usePersonalImmich'
import { personalImmichErrorMessage } from '@/utils/personalImmich'

interface PickerProps {
  visible: boolean
  max: number
  photosOnly?: boolean
  canReconnect?: boolean
  onReconnect?: () => void
  onCancel: () => void
  /** The picker stays open, busy, until this settles. */
  onPick: (photos: PersonalImmichPhoto[]) => Promise<void>
}

// A Modal rather than a route, like MediaPickerModal, so a composer keeps its
// draft. Inside another Modal it must be rendered as that Modal's child.
export function PersonalImmichPicker({
  visible,
  max,
  photosOnly,
  canReconnect,
  onReconnect,
  onCancel,
  onPick,
}: PickerProps) {
  const { t } = useTranslation()
  const { maxVideoDurationSeconds } = useServerLimits()
  const [selected, setSelected] = useState<PersonalImmichPhoto[]>([])
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (visible) setSelected([])
  }, [visible])

  async function confirm() {
    if (busy || selected.length === 0) return
    setBusy(true)
    try {
      await onPick(selected)
    } catch (error) {
      Alert.alert(t('common.error'), personalImmichErrorMessage(error, t, maxVideoDurationSeconds))
    } finally {
      setBusy(false)
    }
  }

  if (!visible) return null
  const cancel = () => {
    if (!busy) onCancel()
  }

  return (
    <Modal visible animationType="slide" presentationStyle="fullScreen" onRequestClose={cancel}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={cancel} disabled={busy} accessibilityRole="button">
            <Text style={[styles.headerButton, busy && styles.disabled]}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('myImmich.title')}</Text>
          <TouchableOpacity onPress={confirm} disabled={busy || selected.length === 0} accessibilityRole="button">
            {busy ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={[styles.headerButton, styles.primary, selected.length === 0 && styles.disabled]}>
                {t('myImmich.addCount', { count: selected.length })}
              </Text>
            )}
          </TouchableOpacity>
        </View>
        {busy && <Text style={styles.busy}>{t('myImmich.preparing')}</Text>}
        <View style={styles.body} pointerEvents={busy ? 'none' : 'auto'}>
          <PersonalImmichBrowser
            selected={selected}
            onChange={setSelected}
            max={max}
            photosOnly={photosOnly}
            canReconnect={canReconnect}
            onReconnect={onReconnect}
          />
        </View>
      </SafeAreaView>
    </Modal>
  )
}

/** The picker for composers: shares the selection and hands back ordinary,
 * already uploaded attachments. */
export function PersonalImmichSharePicker({
  onShared,
  attachedUrls,
  ...props
}: Omit<PickerProps, 'onPick' | 'photosOnly'> & {
  /** What the composer already holds, so nothing gets attached twice. */
  attachedUrls: string[]
  onShared: (items: PersonalImmichShare[]) => void
}) {
  const share = useSharePersonalImmich()
  return <PersonalImmichPicker {...props} onPick={async (photos) => onShared(await share(photos, attachedUrls))} />
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  header: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  headerButton: { fontFamily: fonts.semibold, fontSize: 16, color: colors.textMuted },
  primary: { fontFamily: fonts.bold, color: colors.primary },
  disabled: { opacity: 0.4 },
  headerTitle: { fontFamily: fonts.bold, fontSize: 17, color: colors.textTitle },
  busy: { fontFamily: fonts.semibold, fontSize: 13, color: colors.textMuted, textAlign: 'center', paddingTop: 10 },
  body: { flex: 1 },
})
