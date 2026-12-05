import React from 'react'
import { Text, StyleSheet, TouchableOpacity, Linking } from 'react-native'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import * as WebBrowser from 'expo-web-browser'
import { fetchNavLinks, type NavLink } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'
import { Icon, isIconName } from '@/components/Icon'
import { Surface } from '@/components/style/Surface'
import { profileSectionStyles } from '@/components/profileSectionStyles'
import { useServerFeatureSupport } from '@/hooks/useServerInfo'

// "Family links" on the profile (issue #582): admin-configured links to the
// family's other services. The tab bar is full, so they live here. The
// feature postdates the server feature list: shown only once server-info
// says 'supported'.
export function FamilyLinksSection() {
  const { t } = useTranslation()
  const supported = useServerFeatureSupport('customNavLinks') === 'supported'
  const { data: links = [] } = useQuery({ queryKey: ['nav-links'], queryFn: fetchNavLinks, enabled: supported })

  if (!supported || links.length === 0) return null

  return (
    <Surface variant="section" style={styles.section}>
      <Text style={styles.sectionTitle}>{t('navLinks.title')}</Text>
      {links.map((link) => (
        <TouchableOpacity
          key={link.id}
          style={styles.row}
          accessibilityRole="link"
          onPress={() => void openNavLink(link)}
        >
          <Icon name={isIconName(link.icon) ? link.icon : 'external-link'} size={18} color={colors.primary} />
          <Text style={styles.label} numberOfLines={1}>
            {link.label}
          </Text>
          <Icon name="external-link" size={16} color={colors.textMuted} />
        </TouchableOpacity>
      ))}
    </Surface>
  )
}

// "app" opens an in-app browser sheet (SFSafariViewController / Custom Tab);
// "browser" hands the link to the system browser.
async function openNavLink(link: NavLink) {
  try {
    if (link.openIn === 'app') await WebBrowser.openBrowserAsync(link.url)
    else await Linking.openURL(link.url)
  } catch {
    // Nothing to recover: the OS shows its own error for an unopenable URL.
  }
}

const styles = StyleSheet.create({
  section: profileSectionStyles.section,
  sectionTitle: profileSectionStyles.sectionTitle,
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 10,
  },
  label: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 16,
    color: colors.textTitle,
  },
})
