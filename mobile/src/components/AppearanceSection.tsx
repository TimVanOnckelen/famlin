import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity, Appearance } from 'react-native'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { fetchThemes, localizedThemeText, resolveUiTheme, updateMe, type ThemeSummary } from '@famlin/api-client'

import { colors, DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { Surface } from '@/components/style/Surface'
import { profileSectionStyles } from '@/components/profileSectionStyles'
import { useServerInfo, useServerFeatureSupport } from '@/hooks/useServerInfo'
import { useAuthStore } from '@/stores/authStore'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { cacheResolvedTheme, getThemeTokens, MOBILE_THEME_LEVEL } from '@/themes'

// "Appearance" on the profile (issue #542, feature `uiThemes`): the member's
// theme. A theme can't re-style the running app (styles are built at module
// load), so a choice is saved and cached and takes effect on the next cold
// start. Shown only when the server offers more than one theme this app can
// draw.
// The theme's own tokens (its dark overlay under a dark device scheme), so the
// swatch is drawn in the theme's style: bevel edges, or translucent glass over
// a gradient (two halves; expo-linear-gradient isn't a dependency).
function previewColors(id: string) {
  const theme = getThemeTokens(id)
  const dark = Appearance.getColorScheme() === 'dark' ? theme?.dark : null
  return { ...DEFAULT_COLORS, ...theme?.colors, ...dark }
}

function previewStyle(id: string): string {
  return getThemeTokens(id)?.style ?? 'flat'
}

function previewRadius(id: string, key: 'card' | 's' | 'xsm' | 'pill', fallback: number): number {
  const r = getThemeTokens(id)?.radii as Record<string, number> | undefined
  return r && typeof r[key] === 'number' ? r[key] : fallback
}

function Swatch({ id }: { id: string }) {
  const preview = previewColors(id)
  const style = previewStyle(id)
  const outer = previewRadius(id, 's', radii.s)
  const inner = previewRadius(id, 'card', radii.xsm) > 0 ? radii.xsm : 0
  const pill = previewRadius(id, 'pill', radii.pill)
  const bevel = style === 'bevel'
  const glass = style === 'glass'
  const edge = bevel
    ? {
        borderWidth: 2,
        borderTopColor: preview.bevelLight,
        borderLeftColor: preview.bevelLight,
        borderBottomColor: preview.bevelDark,
        borderRightColor: preview.bevelDark,
      }
    : glass
      ? { borderWidth: 1, borderColor: preview.glassBorder }
      : null
  return (
    <View
      testID={`theme-swatch-${id}`}
      style={[styles.swatch, { backgroundColor: preview.bg, borderColor: preview.border, borderRadius: outer }]}
    >
      {glass && (
        <View style={[StyleSheet.absoluteFill, { borderRadius: outer, overflow: 'hidden', flexDirection: 'row' }]}>
          <View style={{ flex: 1, backgroundColor: preview.glassFrom }} />
          <View style={{ flex: 1, backgroundColor: preview.glassTo }} />
        </View>
      )}
      <View
        testID={`theme-swatch-card-${id}`}
        style={[styles.swatchCard, { backgroundColor: preview.surface, borderRadius: inner }, edge]}
      >
        <View style={[styles.swatchPill, { backgroundColor: preview.primary, borderRadius: Math.min(pill, 4) }]} />
      </View>
    </View>
  )
}

export function AppearanceSection() {
  const { t, i18n } = useTranslation()
  const { user, serverUrl, updateUser } = useAuthStore()
  const { data: serverInfo } = useServerInfo()
  const supported = useServerFeatureSupport('uiThemes') === 'supported'
  const themes = serverInfo?.themes

  const drawable = (themes?.offered ?? []).filter((o) => (o.minClient?.mobile ?? Infinity) <= MOBILE_THEME_LEVEL)
  const show = supported && drawable.length > 1

  const { data: catalog } = useQuery({
    queryKey: ['themes', serverUrl],
    queryFn: rememberNotFound('uiThemes', fetchThemes),
    enabled: show,
    retry: retryUnlessNotFound,
    staleTime: 10 * 60 * 1000,
  })

  const save = useMutation({
    mutationFn: (uiTheme: string | null) => updateMe({ uiTheme }),
    onSuccess: async (updatedUser) => {
      updateUser(updatedUser)
      if (serverUrl) await cacheResolvedTheme(serverUrl, updatedUser.id, themes, updatedUser.uiTheme)
    },
  })

  if (!show) return null

  const choice = user?.uiTheme ?? null
  const resolved = resolveUiTheme({ themes, userTheme: choice, platform: 'mobile', level: MOBILE_THEME_LEVEL })
  const summaries = new Map<string, ThemeSummary>((catalog?.offered ?? []).map((s) => [s.id, s]))
  const language = i18n.language || 'en'
  const textFor = (id: string) => {
    const s = summaries.get(id)
    return {
      name: s ? localizedThemeText(s.name, language) : id,
      description: s ? localizedThemeText(s.description, language) : '',
    }
  }
  // "Server default" is selected when the member has no (valid) own pick.
  const ownPick = choice && drawable.some((o) => o.id === choice) ? choice : null

  const options: { key: string; value: string | null; previewId: string; name: string; description: string }[] = [
    {
      key: '__default',
      value: null,
      previewId: resolveUiTheme({ themes, userTheme: null, platform: 'mobile', level: MOBILE_THEME_LEVEL }).id,
      name: t('profile.appearance.serverDefault'),
      description: t('profile.appearance.serverDefaultDescription'),
    },
    ...drawable.map((o) => ({ key: o.id, value: o.id, previewId: o.id, ...textFor(o.id) })),
  ]

  return (
    <Surface variant="section" style={styles.section}>
      <Text style={styles.sectionTitle}>{t('profile.appearance.title')}</Text>
      <View accessibilityRole="radiogroup">
        {options.map((option) => {
          const selected = option.value === ownPick
          return (
            <TouchableOpacity
              key={option.key}
              style={[styles.option, selected && styles.optionSelected]}
              accessibilityRole="radio"
              accessibilityState={{ selected }}
              accessibilityLabel={option.name}
              onPress={() => save.mutate(option.value)}
              disabled={save.isPending}
            >
              <Swatch id={option.previewId} />
              <View style={styles.optionText}>
                <Text style={styles.optionName}>{option.name}</Text>
                {option.description ? <Text style={styles.optionDescription}>{option.description}</Text> : null}
              </View>
              <View style={[styles.radio, selected && styles.radioSelected]}>
                {selected && <View style={styles.radioDot} />}
              </View>
            </TouchableOpacity>
          )
        })}
      </View>
      {resolved.fellBack && <Text style={styles.note}>{t('profile.appearance.fellBack')}</Text>}
      {(save.isSuccess || save.isPending) && <Text style={styles.note}>{t('profile.appearance.appliesNextTime')}</Text>}
      {save.isError && <Text style={styles.error}>{t('profile.appearance.saveFailed')}</Text>}
    </Surface>
  )
}

const styles = StyleSheet.create({
  section: profileSectionStyles.section,
  sectionTitle: profileSectionStyles.sectionTitle,
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    minHeight: 44,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: radii.md,
    borderWidth: 1.5,
    borderColor: 'transparent',
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: colors.primaryTint },
  swatch: {
    width: 56,
    height: 44,
    borderRadius: radii.s,
    borderWidth: 1,
    padding: 6,
    justifyContent: 'center',
  },
  swatchCard: { borderRadius: radii.xsm, padding: 4, alignItems: 'flex-start' },
  swatchPill: { width: 22, height: 8, borderRadius: radii.pill },
  optionText: { flex: 1 },
  optionName: { fontFamily: fonts.extrabold, fontSize: 15, color: colors.textTitle },
  optionDescription: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 18, color: colors.textMuted },
  radio: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radioSelected: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  note: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 19, color: colors.textMuted, marginTop: 10 },
  error: { fontFamily: fonts.semibold, fontSize: 13, color: colors.danger, marginTop: 10 },
})
