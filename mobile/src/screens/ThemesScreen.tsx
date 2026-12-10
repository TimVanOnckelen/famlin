import React, { useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, DevSettings } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { useNavigation } from '@react-navigation/native'
import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { updateMe } from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { elevation } from '@/constants/elevation'
import { Icon } from '@/components/Icon'
import { ScreenHeader } from '@/components/ScreenHeader'
import { ThemeThumb } from '@/components/ThemeThumb'
import { ThemeApplySheet } from '@/components/ThemeApplySheet'
import { useThemeCatalog } from '@/hooks/useThemeCatalog'
import { useAuthStore } from '@/stores/authStore'
import { cacheResolvedTheme, getActiveThemeId } from '@/themes'

// The theme store on the phone (issue #542, StoreMobile design): Profile →
// Appearance → Themes. A theme can't re-style the running app (styles are
// built at module load), so picking one saves the choice (profile + local
// cache) and it shows from the next cold start.
//
// There is deliberately no in-app restart: it would need `expo-updates`
// (reloadAsync), a native module that also changes how OTA updates behave.
// "Restart and apply" therefore saves and asks the member to close and reopen
// Famlin; in development builds it reloads the JS bundle instead.
export function ThemesScreen() {
  const { t, i18n } = useTranslation()
  const navigation = useNavigation<any>()
  const { updateUser, serverUrl } = useAuthStore()
  const { themes, catalog, isCommunity, drawable, textFor, resolved, defaultId, ownPick } = useThemeCatalog(
    i18n.language || 'en'
  )
  // The id in the sheet (null = follow the server default).
  const [pending, setPending] = useState<{ value: string | null } | null>(null)
  const [saved, setSaved] = useState(false)

  const save = useMutation({
    mutationFn: (uiTheme: string | null) => updateMe({ uiTheme }),
    onSuccess: async (updatedUser) => {
      updateUser(updatedUser)
      if (serverUrl) await cacheResolvedTheme(serverUrl, updatedUser.id, themes, updatedUser.uiTheme, catalog?.offered)
    },
  })

  const running = getActiveThemeId()
  const sheetId = pending ? (pending.value ?? defaultId) : null
  const sheetTheme = sheetId ? catalog?.offered.find((s) => s.id === sheetId) : undefined
  const closeSheet = () => {
    setPending(null)
    setSaved(false)
    save.reset()
  }
  const apply = (restart: boolean) => {
    if (!pending) return
    save.mutate(pending.value, {
      onSuccess: () => {
        if (!restart) return closeSheet()
        if (__DEV__) DevSettings.reload()
        else setSaved(true)
      },
    })
  }

  const note = resolved.fellBack
    ? t('profile.appearance.fellBack')
    : resolved.id !== running
      ? t('profile.appearance.appliesNextTime')
      : null

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <ScreenHeader title={t('themeStore.title')} onBack={() => navigation.goBack()} />
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.subtitle}>{t('themeStore.subtitle')}</Text>
        <View accessibilityRole="radiogroup" style={styles.grid}>
          {drawable.map((option) => {
            const text = textFor(option.id)
            const chosen = option.id === resolved.id
            const current = option.id === running
            return (
              <TouchableOpacity
                key={option.id}
                style={[styles.card, current && styles.cardCurrent, chosen && styles.cardChosen]}
                accessibilityRole="radio"
                accessibilityState={{ selected: chosen }}
                accessibilityLabel={text.name}
                onPress={() => (chosen ? undefined : setPending({ value: option.id }))}
              >
                <ThemeThumb
                  id={option.id}
                  style={option.style}
                  label={t('themeStore.thumbLabel', { name: text.name })}
                />
                <View style={styles.cardFoot}>
                  <Text style={styles.cardName} numberOfLines={1}>
                    {text.name}
                  </Text>
                  {isCommunity(option.id) && <Text style={styles.community}>{t('themeStore.community')}</Text>}
                  {(chosen || current) && (
                    <View style={[styles.tick, !chosen && styles.tickCurrent]}>
                      <Icon name="check" size={12} color={colors.white} />
                    </View>
                  )}
                </View>
                {option.author && (
                  <Text style={styles.author} numberOfLines={1}>
                    {t('themeStore.by', { name: option.author.name })}
                  </Text>
                )}
              </TouchableOpacity>
            )
          })}
        </View>
        {ownPick && (
          <TouchableOpacity
            style={styles.defaultLink}
            accessibilityRole="button"
            onPress={() => setPending({ value: null })}
          >
            <Text style={styles.defaultLinkText}>
              {t('themeStore.useServerDefault', { theme: textFor(defaultId).name })}
            </Text>
          </TouchableOpacity>
        )}
        {note && <Text style={styles.note}>{note}</Text>}
        <Text style={styles.note}>{t('themeStore.footer')}</Text>
      </ScrollView>

      <ThemeApplySheet
        visible={!!pending}
        themeName={sheetId ? textFor(sheetId).name : ''}
        screenshots={
          sheetTheme?.screenshots?.length
            ? { themeId: sheetTheme.id, version: sheetTheme.version, list: sheetTheme.screenshots }
            : undefined
        }
        saving={save.isPending}
        saved={saved}
        error={save.isError}
        onRestart={() => apply(true)}
        onLater={() => apply(false)}
        onClose={closeSheet}
      />
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 14 },
  subtitle: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20, color: colors.textMuted },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: {
    width: '47.5%',
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: 8,
    gap: 8,
    borderWidth: 2,
    borderColor: 'transparent',
    ...elevation.section,
  },
  cardCurrent: { borderColor: colors.primaryLight },
  cardChosen: { borderColor: colors.primary },
  cardFoot: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 4, paddingBottom: 4 },
  cardName: { flex: 1, fontFamily: fonts.extrabold, fontSize: 15, color: colors.textTitle },
  tick: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  author: {
    fontFamily: fonts.regular,
    fontSize: 12,
    color: colors.textMuted,
    paddingHorizontal: 4,
    paddingBottom: 4,
  },
  community: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.textMuted,
    backgroundColor: colors.bg,
    borderRadius: radii.pill,
    paddingHorizontal: 8,
    paddingVertical: 2,
    overflow: 'hidden',
  },
  tickCurrent: { backgroundColor: colors.primaryLight },
  defaultLink: { minHeight: 44, justifyContent: 'center' },
  defaultLinkText: { fontFamily: fonts.extrabold, fontSize: 14, color: colors.primary },
  note: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 19, color: colors.textMuted },
})
