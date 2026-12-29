import { Button } from '@famlin/ui/button'
import { SectionCard } from '@famlin/ui/common/section-card'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { fetchThemes, localizedThemeText, resolveUiTheme, type ServerInfo, type User } from '@famlin/api-client'
import { WEB_THEME_LEVEL } from '@/utils/theme'

// Profile → Appearance (issue #542): a compact summary of the member's theme
// with a link to the theme store (ThemeStorePage). Hidden when the server has
// no themes feature or fewer than two themes this client can draw.
export function AppearanceSummary({
  user,
  serverInfo,
  onOpenThemes,
}: {
  user: User
  serverInfo: ServerInfo | undefined
  onOpenThemes?: () => void
}) {
  const { t, i18n } = useTranslation()
  const supported = serverInfo?.features?.includes('uiThemes') ?? false
  const { data: catalog } = useQuery({ queryKey: ['themes'], queryFn: fetchThemes, enabled: supported })
  if (!supported || !catalog || !onOpenThemes) return null
  const drawable = catalog.offered.filter((theme) => (theme.minClient?.web ?? Infinity) <= WEB_THEME_LEVEL)
  if (drawable.length < 2) return null

  const { id } = resolveUiTheme({
    themes: serverInfo?.themes,
    userTheme: user.uiTheme ?? null,
    platform: 'web',
    level: WEB_THEME_LEVEL,
  })
  const current = drawable.find((theme) => theme.id === id) ?? drawable[0]
  const name = localizedThemeText(current.name, i18n.language)

  return (
    <section>
      <SectionCard title={<h2>{t('profile.appearance.title')}</h2>}>
        <div className="profile-setting-row">
          <div>
            <div className="profile-setting-label">{t('profile.appearance.currentTheme', { name })}</div>
            <div className="profile-setting-desc">{t('profile.appearance.description')}</div>
          </div>
          <Button type="button" variant="secondary" onClick={onOpenThemes}>
            {t('profile.appearance.change')}
          </Button>
        </div>
      </SectionCard>
    </section>
  )
}
