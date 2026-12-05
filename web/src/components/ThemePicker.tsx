import { useRef, type CSSProperties, type KeyboardEvent } from 'react'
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
// Under a family brand the real app keeps the brand's primary, so the preview
// pins the same vars inline (inline beats the theme's non-important primary).
const BRAND_PRIMARY_VARS = [
  '--fam-primary',
  '--fam-primary-dark',
  '--fam-primary-light',
  '--fam-primary-tint',
  '--fam-primary-rgb',
  '--fam-grad',
]

function brandPreviewStyle(): CSSProperties {
  const style: Record<string, string> = {}
  for (const name of BRAND_PRIMARY_VARS) {
    const value = document.documentElement.style.getPropertyValue(name)
    if (value) style[name] = value
  }
  return style as CSSProperties
}

function ThemePreview({ id, style, branded }: { id: string; style?: string; branded: boolean }) {
  return (
    <span
      className="theme-preview"
      data-theme={id === DEFAULT_UI_THEME ? undefined : id}
      data-style={style && style !== 'flat' ? style : undefined}
      style={branded ? brandPreviewStyle() : undefined}
      aria-hidden="true"
    >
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
  const radios = useRef<(HTMLButtonElement | null)[]>([])

  if (!supported || !catalog) return null
  const drawable = catalog.offered.filter((theme) => (theme.minClient?.web ?? Infinity) <= WEB_THEME_LEVEL)
  if (drawable.length < 2) return null

  const name = (theme: ThemeSummary) => localizedThemeText(theme.name, i18n.language)
  const defaultTheme = drawable.find((theme) => theme.id === catalog.default) ?? drawable[0]
  const selected = user.uiTheme ?? null
  // "Server default" is checked unless the member has a valid own pick.
  const ownPick = selected && drawable.some((theme) => theme.id === selected) ? selected : null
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

  const checkedIndex = options.findIndex((option) => option.value === ownPick)
  const tabStop = checkedIndex === -1 ? 0 : checkedIndex
  const onKeyDown = (event: KeyboardEvent, index: number) => {
    const last = options.length - 1
    let next: number
    if (event.key === 'ArrowDown' || event.key === 'ArrowRight') next = index === last ? 0 : index + 1
    else if (event.key === 'ArrowUp' || event.key === 'ArrowLeft') next = index === 0 ? last : index - 1
    else if (event.key === 'Home') next = 0
    else if (event.key === 'End') next = last
    else return
    event.preventDefault()
    radios.current[next]?.focus()
    if (options[next].value !== ownPick && !choose.isPending) choose.mutate(options[next].value)
  }

  return (
    <section className="profile-section">
      <h2 className="profile-section-title">{t('profile.appearance.title')}</h2>
      <div className="profile-setting-desc">{t('profile.appearance.description')}</div>
      <div className="theme-options" role="radiogroup" aria-label={t('profile.appearance.title')}>
        {options.map((option, index) => {
          const checked = ownPick === option.value
          return (
            <button
              key={option.key}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={index === tabStop ? 0 : -1}
              ref={(el) => {
                radios.current[index] = el
              }}
              onKeyDown={(event) => onKeyDown(event, index)}
              className={`theme-option${checked ? ' theme-option-selected' : ''}`}
              aria-disabled={choose.isPending || undefined}
              onClick={() => !checked && !choose.isPending && choose.mutate(option.value)}
            >
              <ThemePreview id={option.theme.id} style={option.theme.style} branded={!!serverInfo?.branding} />
              <span className="theme-option-title">{option.title}</span>
              <span className="theme-option-desc">{option.description}</span>
            </button>
          )
        })}
      </div>
      {choose.isError && (
        <p className="theme-fallback-note" role="alert">
          {t('profile.appearance.saveError')}
        </p>
      )}
      {fellBack && (
        <p className="theme-fallback-note" role="status">
          {t('profile.appearance.fellBack')}
        </p>
      )}
    </section>
  )
}
