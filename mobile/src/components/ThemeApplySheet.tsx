import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity, Modal, Pressable, ActivityIndicator } from 'react-native'
import { useTranslation } from 'react-i18next'
import type { ThemeScreenshot } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'
import { ThemeScreenshotStrip } from './ThemeScreenshotStrip'

interface ThemeApplySheetProps {
  visible: boolean
  themeName: string
  // The theme's author screenshots, when it is an installed one that has them.
  screenshots?: { themeId: string; version: number; list: ThemeScreenshot[] }
  saving: boolean
  // True once the choice is saved and the member asked to restart: the app
  // can't restart itself in a store build, so it says what to do instead.
  saved: boolean
  error: boolean
  onRestart: () => void
  onLater: () => void
  onClose: () => void
}

// The theme store's apply sheet (design "StoreMobile"). A theme is built into
// the app's styles when it starts, so changing it needs a fresh start.
export function ThemeApplySheet({
  visible,
  themeName,
  screenshots,
  saving,
  saved,
  error,
  onRestart,
  onLater,
  onClose,
}: ThemeApplySheetProps) {
  const { t } = useTranslation()

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={saving ? undefined : onClose}>
        <Pressable
          style={styles.sheet}
          onPress={(e) => e.stopPropagation()}
          accessibilityViewIsModal
          accessibilityLabel={t('themeStore.sheetTitle', { name: themeName })}
        >
          <View style={styles.grabber} />
          {saved ? (
            <>
              <Text style={styles.title}>{t('themeStore.savedTitle')}</Text>
              <Text style={styles.description}>{t('themeStore.closeAndReopen')}</Text>
              <TouchableOpacity style={styles.primary} onPress={onClose} accessibilityRole="button">
                <Text style={styles.primaryText}>{t('themeStore.done')}</Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <Text style={styles.title}>{t('themeStore.sheetTitle', { name: themeName })}</Text>
              {screenshots && (
                <ThemeScreenshotStrip
                  themeId={screenshots.themeId}
                  version={screenshots.version}
                  name={themeName}
                  screenshots={screenshots.list}
                />
              )}
              <Text style={styles.description}>{t('themeStore.sheetBody')}</Text>
              <TouchableOpacity
                style={[styles.primary, saving && styles.disabled]}
                onPress={onRestart}
                disabled={saving}
                accessibilityRole="button"
              >
                {saving ? (
                  <ActivityIndicator size="small" color={colors.white} />
                ) : (
                  <Text style={styles.primaryText}>{t('themeStore.restartAndApply')}</Text>
                )}
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.secondary, saving && styles.disabled]}
                onPress={onLater}
                disabled={saving}
                accessibilityRole="button"
              >
                <Text style={styles.secondaryText}>{t('themeStore.nextTime')}</Text>
              </TouchableOpacity>
              {error && <Text style={styles.error}>{t('profile.appearance.saveFailed')}</Text>}
            </>
          )}
        </Pressable>
      </Pressable>
    </Modal>
  )
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,20,25,0.5)' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radii.xxxl,
    borderTopRightRadius: radii.xxxl,
    paddingHorizontal: 20,
    paddingTop: 10,
    paddingBottom: 32,
    gap: 10,
  },
  grabber: { width: 36, height: 5, borderRadius: 3, backgroundColor: colors.border, alignSelf: 'center' },
  title: { fontFamily: fonts.extrabold, fontSize: 18, color: colors.textTitle },
  description: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, color: colors.textMuted },
  primary: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  primaryText: { fontFamily: fonts.extrabold, fontSize: 15, color: colors.white },
  secondary: {
    minHeight: 44,
    borderRadius: radii.pill,
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
  },
  secondaryText: { fontFamily: fonts.extrabold, fontSize: 15, color: colors.primaryDark },
  disabled: { opacity: 0.6 },
  error: { fontFamily: fonts.semibold, fontSize: 13, color: colors.danger },
})
