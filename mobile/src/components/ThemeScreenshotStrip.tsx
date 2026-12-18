import React from 'react'
import { View, Text, StyleSheet, ScrollView, Image } from 'react-native'
import { useTranslation } from 'react-i18next'
import { localizedThemeText, screenshotsFor, themeScreenshotUrl, type ThemeScreenshot } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'

const HEIGHT = 260
// The catalog gives no sizes, so each kind gets its usual shape.
const ASPECT = { mobile: 780 / 1688, desktop: 16 / 10 }

// An installed theme's author screenshots in the store's apply sheet
// (issue #542): a horizontal strip, phone screenshots first.
export function ThemeScreenshotStrip({
  themeId,
  version,
  name,
  screenshots,
}: {
  themeId: string
  version: number
  name: string
  screenshots: ThemeScreenshot[] | undefined
}) {
  const { t, i18n } = useTranslation()
  const shots = screenshotsFor(screenshots, 'mobile')
  if (shots.length === 0) return null
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      accessibilityLabel={t('themeStore.screenshots', { name })}
    >
      {shots.map((shot) => (
        <View key={shot.n} style={styles.item}>
          <Image
            source={{ uri: themeScreenshotUrl(themeId, shot.n, version) }}
            style={[styles.image, { width: HEIGHT * ASPECT[shot.device ?? 'desktop'] }]}
            resizeMode="cover"
            accessible
            accessibilityRole="image"
            testID={`theme-screenshot-${shot.n}`}
            accessibilityLabel={localizedThemeText(shot.alt, i18n.language) || name}
          />
          {shot.device && <Text style={styles.device}>{t(`themeStore.screenshotDevice.${shot.device}`)}</Text>}
        </View>
      ))}
    </ScrollView>
  )
}

const styles = StyleSheet.create({
  row: { gap: 10, paddingVertical: 4 },
  item: { gap: 4, alignItems: 'center' },
  image: {
    height: HEIGHT,
    borderRadius: radii.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.bg,
  },
  device: { fontFamily: fonts.semibold, fontSize: 12, color: colors.textMuted },
})
