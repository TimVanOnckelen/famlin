import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native'
import { useNavigation } from '@react-navigation/native'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'
import { Icon } from '@/components/Icon'
import { Surface } from '@/components/style/Surface'
import { profileSectionStyles } from '@/components/profileSectionStyles'
import { useThemeCatalog } from '@/hooks/useThemeCatalog'

// "Appearance" on the profile (issue #542, feature `uiThemes`): a compact
// summary of the member's theme that opens the theme store screen (Themes).
// Shown only when the server offers more than one theme this app can draw.
export function AppearanceSection() {
  const { t, i18n } = useTranslation()
  const navigation = useNavigation<any>()
  const { show, textFor, resolved } = useThemeCatalog(i18n.language || 'en')
  if (!show) return null

  return (
    <Surface variant="section" style={styles.section}>
      <Text style={styles.sectionTitle}>{t('profile.appearance.title')}</Text>
      <TouchableOpacity
        style={styles.row}
        accessibilityRole="button"
        accessibilityLabel={t('profile.appearance.change')}
        onPress={() => navigation.navigate('Themes')}
      >
        <Text style={styles.name}>{t('profile.appearance.currentTheme', { name: textFor(resolved.id).name })}</Text>
        <View style={styles.change}>
          <Text style={styles.changeText}>{t('profile.appearance.change')}</Text>
          <Icon name="chevron-right" size={16} color={colors.primary} />
        </View>
      </TouchableOpacity>
    </Surface>
  )
}

const styles = StyleSheet.create({
  section: profileSectionStyles.section,
  sectionTitle: profileSectionStyles.sectionTitle,
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, gap: 12 },
  name: { flex: 1, fontFamily: fonts.extrabold, fontSize: 15, color: colors.textTitle },
  change: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  changeText: { fontFamily: fonts.extrabold, fontSize: 14, color: colors.primary },
})
