import { useQuery } from '@tanstack/react-query'
import { fetchThemes, localizedThemeText, resolveUiTheme, type ThemeSummary } from '@famlin/api-client'

import { useServerInfo, useServerFeatureSupport } from '@/hooks/useServerInfo'
import { useAuthStore } from '@/stores/authStore'
import { rememberNotFound, retryUnlessNotFound } from '@/utils/serverFeatures'
import { MOBILE_THEME_LEVEL } from '@/themes'

// What the Appearance summary and the theme store screen (issue #542, feature
// `uiThemes`) share: the themes this app can draw (from server-info, which is
// already cached), their localised text (GET /api/themes), and which one the
// member has chosen. `show` is false without the feature or with fewer than
// two drawable themes.
export function useThemeCatalog(language: string) {
  const { user, serverUrl } = useAuthStore()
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

  const summaries = new Map<string, ThemeSummary>((catalog?.offered ?? []).map((s) => [s.id, s]))
  const textFor = (id: string) => {
    const s = summaries.get(id)
    return {
      name: s ? localizedThemeText(s.name, language) : id,
      description: s ? localizedThemeText(s.description, language) : '',
      tags: s?.tags ?? [],
    }
  }
  const choice = user?.uiTheme ?? null
  const resolved = resolveUiTheme({ themes, userTheme: choice, platform: 'mobile', level: MOBILE_THEME_LEVEL })
  const defaultId = resolveUiTheme({ themes, userTheme: null, platform: 'mobile', level: MOBILE_THEME_LEVEL }).id
  // Own pick only while it is still offered and drawable.
  const ownPick = choice && drawable.some((o) => o.id === choice) ? choice : null

  return { show, themes, drawable, textFor, resolved, defaultId, ownPick, serverUrl }
}
