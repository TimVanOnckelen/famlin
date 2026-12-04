import { useTranslation } from 'react-i18next'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  DEFAULT_UI_THEME,
  fetchThemes,
  localizedThemeText,
  resolveUiTheme,
  updateMe,
  type ServerInfo,
  type ThemeSummary,
  type User,
} from '@famlin/api-client'
import { useAuthStore } from '@/stores/authStore'
import { WEB_THEME_LEVEL } from '@/utils/theme'

// A tiny mock drawn with the theme's own tokens: the scoped stylesheet
// styles anything inside an element carrying data-theme (famlin: none).
function ThemePreview({ id }: { id: string }) {
  return (
    <span className="theme-preview" data-theme={id === DEFAULT_UI_THEME ? undefined : id} aria-hidden="true">
      <span className="theme-preview-card">
        <span className="theme-preview-title" />
        <span className="theme-preview-line" />
        <span className="theme-preview-button" />
      </span>
    </span>
  )
}

// Profile → Appearance (issue #542): pick a theme the server offers, or
// follow the server default (`uiTheme: null`). The chosen theme is applied
// by useUiTheme as soon as the cached user changes.
export function ThemePicker({ user, serverInfo }: { user: User; serverInfo: ServerInfo | undefined }) {
  const { t, i18n } = useTranslation()
  const { updateUser } = useAuthStore()
  const supported = serverInfo?.features?.includes('uiThemes') ?? false
  const { data: catalog } = useQuery({ queryKey: ['themes'], queryFn: fetchThemes, enabled: supported })

  const choose = useMutation({
    mutationFn: (uiTheme: string | null) => updateMe({ uiTheme }),
    onSuccess: (updated) => updateUser(updated),
  })

  if (!supported || !catalog) return null
  const drawable = catalog.offered.filter((theme) => (theme.minClient?.web ?? Infinity) <= WEB_THEME_LEVEL)
  if (drawable.length < 2) return null

  const name = (theme: ThemeSummary) => localizedThemeText(theme.name, i18n.language)
  const defaultTheme = drawable.find((theme) => theme.id === catalog.default) ?? drawable[0]
  const selected = user.uiTheme ?? null
  const { fellBack } = resolveUiTheme({
    themes: serverInfo?.themes,
    userTheme: selected,
    platform: 'web',
    level: WEB_THEME_LEVEL,
  })

  const options: { key: string; value: string | null; theme: ThemeSummary; title: string; description: string }[] = [
    {
      key: 'default',
      value: null,
      theme: defaultTheme,
      title: t('profile.appearance.serverDefault'),
      description: t('profile.appearance.serverDefaultDescription', { theme: name(defaultTheme) }),
    },
    ...drawable.map((theme) => ({
      key: theme.id,
      value: theme.id,
      theme,
      title: name(theme),
      description: localizedThemeText(theme.description, i18n.language),
    })),
  ]

  return (
    <section className="profile-section">
      <h2 className="profile-section-title">{t('profile.appearance.title')}</h2>
      <div className="profile-setting-desc">{t('profile.appearance.description')}</div>
      <div className="theme-options" role="radiogroup" aria-label={t('profile.appearance.title')}>
        {options.map((option) => {
          const checked = selected === option.value
          return (
            <button
              key={option.key}
              type="button"
              role="radio"
              aria-checked={checked}
              className={`theme-option${checked ? ' theme-option-selected' : ''}`}
              disabled={choose.isPending}
              onClick={() => !checked && choose.mutate(option.value)}
            >
              <ThemePreview id={option.theme.id} />
              <span className="theme-option-title">{option.title}</span>
              <span className="theme-option-desc">{option.description}</span>
            </button>
          )
        })}
      </div>
      {fellBack && (
        <p className="theme-fallback-note" role="status">
          {t('profile.appearance.fellBack')}
        </p>
      )}
    </section>
  )
}
