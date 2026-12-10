import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery } from '@tanstack/react-query'
import {
  fetchServerInfo,
  fetchThemes,
  localizedThemeText,
  resolveThemeLayout,
  resolveUiTheme,
  themeAuthorUrl,
  updateMe,
  type ThemeAuthor,
  type ThemeSummary,
  type User,
} from '@famlin/api-client'
import { AppShell } from '@/components/AppShell'
import { Icon } from '@/components/Icon'
import { ThemeScreenshots } from '@/components/ThemeScreenshots'
import { ThemeThumb } from '@/components/ThemeThumb'
import { useAuthStore } from '@/stores/authStore'
import { WEB_THEME_LEVEL, applyTheme } from '@/utils/theme'
import './ThemeStorePage.css'

// "by <name>": a link to the author's GitHub profile when they gave one.
function ThemeAuthorLine({ author }: { author: ThemeAuthor }) {
  const { t } = useTranslation()
  const url = themeAuthorUrl(author)
  // The name is spliced in around a placeholder so it can be a link.
  const [before = '', after = ''] = t('themeStore.by', { name: '\u0001', interpolation: { escapeValue: false } }).split(
    '\u0001'
  )
  return (
    <p className="theme-store-author">
      {before}
      {url ? (
        <a href={url} target="_blank" rel="noopener noreferrer nofollow">
          {author.name}
        </a>
      ) : (
        author.name
      )}
      {after}
    </p>
  )
}

// The theme store (issue #542, feature `uiThemes`): Profile → Appearance →
// Themes. Cards with a drawn miniature, Apply (saved to the member's profile)
// and Preview (drawn on this page only, with a bar to apply or cancel; it
// always reverts when the page is left).
export function ThemeStorePage({
  user,
  onBack,
  onFeed,
  onPhotos,
  onChat,
  onFavorites,
  onWiki,
  onNotifications,
  onMembers,
  onSearch,
  onProfile,
  onLogout,
}: {
  user: User
  onBack: () => void
  onFeed: () => void
  onPhotos?: () => void
  onChat?: () => void
  onFavorites?: () => void
  onWiki?: () => void
  onNotifications?: () => void
  onMembers?: () => void
  onSearch?: (groupId?: string) => void
  onProfile: () => void
  onLogout: () => void
}) {
  const { t, i18n } = useTranslation()
  const { updateUser } = useAuthStore()
  const [tag, setTag] = useState<string | null>(null)
  const [previewId, setPreviewId] = useState<string | null>(null)

  const { data: serverInfo } = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const supported = serverInfo?.features?.includes('uiThemes') ?? false
  const { data: catalog } = useQuery({ queryKey: ['themes'], queryFn: fetchThemes, enabled: supported })

  // Restoring must use the *latest* member and server info, also from the
  // unmount cleanup, so it reads them through a ref.
  const latest = useRef({ themes: serverInfo?.themes, userTheme: user.uiTheme ?? null })
  useEffect(() => {
    latest.current = { themes: serverInfo?.themes, userTheme: user.uiTheme ?? null }
  }, [serverInfo?.themes, user.uiTheme])
  const previewing = useRef(false)

  const restoreCurrent = () => {
    const { id, style, hasDark, cssUrl, layout } = resolveUiTheme({
      ...latest.current,
      platform: 'web',
      level: WEB_THEME_LEVEL,
    })
    applyTheme({ id, style, hasDark, fellBack: false, cssUrl, layout }, { remember: true })
  }
  useEffect(
    () => () => {
      if (previewing.current) restoreCurrent()
    },
    []
  )

  const choose = useMutation({
    mutationFn: (uiTheme: string | null) => updateMe({ uiTheme }),
    onSuccess: (updated) => updateUser(updated),
    onError: () => restoreCurrent(),
  })

  const shell = {
    user,
    active: 'profile' as const,
    onFeed,
    onPhotos,
    onChat,
    onFavorites,
    onWiki,
    onNotifications,
    onMembers,
    onSearch,
    onProfile,
    onLogout,
  }

  const drawable = (catalog?.offered ?? []).filter((theme) => (theme.minClient?.web ?? Infinity) <= WEB_THEME_LEVEL)
  const name = (theme: ThemeSummary) => localizedThemeText(theme.name, i18n.language)
  const current = resolveUiTheme({
    themes: serverInfo?.themes,
    userTheme: user.uiTheme ?? null,
    platform: 'web',
    level: WEB_THEME_LEVEL,
  })
  const defaultTheme = drawable.find((theme) => theme.id === catalog?.default) ?? drawable[0]
  const ownPick = user.uiTheme && drawable.some((theme) => theme.id === user.uiTheme) ? user.uiTheme : null
  const tags = ['modern', 'retro'].filter((tagId) => drawable.some((theme) => theme.tags?.includes(tagId)))
  const tagLabel = (tagId: string) => t(`themeStore.tags.${tagId}`, { defaultValue: tagId })
  const visible = tag ? drawable.filter((theme) => theme.tags?.includes(tag)) : drawable
  const previewTheme = drawable.find((theme) => theme.id === previewId)

  const startPreview = (theme: ThemeSummary) => {
    applyTheme(
      {
        id: theme.id,
        style: theme.style,
        hasDark: theme.hasDark,
        fellBack: false,
        cssUrl: theme.source === 'catalog' ? theme.cssUrl : undefined,
        layout: resolveThemeLayout(theme.style, theme.layout),
      },
      { remember: false }
    )
    previewing.current = true
    setPreviewId(theme.id)
  }
  const cancelPreview = () => {
    previewing.current = false
    setPreviewId(null)
    restoreCurrent()
  }
  // Applying keeps what is drawn: the saved choice re-draws it through
  // useUiTheme, and a failed save restores the previous theme (onError).
  const apply = (uiTheme: string | null) => {
    previewing.current = false
    setPreviewId(null)
    choose.mutate(uiTheme)
  }

  return (
    <AppShell {...shell}>
      <div className="theme-store">
        <div className="theme-store-top">
          <button type="button" className="theme-store-back" onClick={onBack} aria-label={t('themeStore.back')}>
            <Icon name="chevron-left" size={16} strokeWidth={2.5} />
          </button>
          <span className="theme-store-crumb">{t('themeStore.breadcrumb')}</span>
        </div>
        <div className="theme-store-head">
          <div className="theme-store-head-text">
            <h1 className="theme-store-title">{t('themeStore.title')}</h1>
            <p className="theme-store-subtitle">{t('themeStore.subtitle')}</p>
          </div>
          {tags.length > 0 && (
            <div className="theme-store-filters" role="group" aria-label={t('themeStore.filterLabel')}>
              {[null, ...tags].map((tagId) => (
                <button
                  key={tagId ?? 'all'}
                  type="button"
                  className={`theme-store-chip${tag === tagId ? ' theme-store-chip-on' : ''}`}
                  aria-pressed={tag === tagId}
                  onClick={() => setTag(tagId)}
                >
                  {tagId ? tagLabel(tagId) : t('themeStore.tags.all')}
                </button>
              ))}
            </div>
          )}
        </div>

        {drawable.length < 2 ? (
          <p className="theme-store-empty">{t('themeStore.none')}</p>
        ) : (
          <div className="theme-store-grid">
            {visible.map((theme) => {
              const label = name(theme)
              const active = theme.id === current.id
              const previewingThis = theme.id === previewId
              return (
                <article
                  key={theme.id}
                  className={`theme-store-card${active ? ' theme-store-card-active' : ''}`}
                  aria-labelledby={`theme-card-${theme.id}`}
                  data-theme-card={theme.id}
                >
                  <ThemeThumb
                    id={theme.id}
                    style={theme.style}
                    label={t('themeStore.thumbLabel', { name: label })}
                    branded={!!serverInfo?.branding}
                    community={theme.source === 'catalog'}
                    webNav={resolveThemeLayout(theme.style, theme.layout).webNav}
                    cssUrl={theme.cssUrl ?? serverInfo?.themes?.offered.find((o) => o.id === theme.id)?.cssUrl}
                  />
                  <div className="theme-store-card-head">
                    <h2 className="theme-store-card-name" id={`theme-card-${theme.id}`}>
                      {label}
                    </h2>
                    {theme.source === 'catalog' && (
                      <span className="theme-store-badge theme-store-badge-community">{t('themeStore.community')}</span>
                    )}
                    <span className="theme-store-badge">
                      {theme.id === catalog?.default
                        ? t('themeStore.tags.default')
                        : theme.tags?.[0]
                          ? tagLabel(theme.tags[0])
                          : null}
                    </span>
                  </div>
                  {theme.author && <ThemeAuthorLine author={theme.author} />}
                  <p className="theme-store-blurb">{localizedThemeText(theme.description, i18n.language)}</p>
                  <ThemeScreenshots
                    themeId={theme.id}
                    version={theme.version}
                    name={label}
                    screenshots={theme.screenshots}
                  />
                  <div className="theme-store-actions">
                    {active ? (
                      <span className="theme-store-inuse">
                        <Icon name="check" size={14} strokeWidth={2.6} />
                        {t('themeStore.inUse')}
                      </span>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="theme-store-btn theme-store-btn-primary"
                          aria-label={t('themeStore.applyNamed', { name: label })}
                          disabled={choose.isPending}
                          onClick={() => apply(theme.id)}
                        >
                          {t('themeStore.apply')}
                        </button>
                        <button
                          type="button"
                          className="theme-store-btn theme-store-btn-outline"
                          aria-label={t('themeStore.previewNamed', { name: label })}
                          aria-pressed={previewingThis}
                          onClick={() => startPreview(theme)}
                        >
                          {t('themeStore.preview')}
                        </button>
                      </>
                    )}
                  </div>
                </article>
              )
            })}
          </div>
        )}

        {defaultTheme && drawable.length >= 2 && (
          <p className="theme-store-default">
            {ownPick ? (
              <button
                type="button"
                className="theme-store-link"
                disabled={choose.isPending}
                onClick={() => apply(null)}
              >
                {t('themeStore.useServerDefault', { theme: name(defaultTheme) })}
              </button>
            ) : (
              t('themeStore.followingServerDefault', { theme: name(defaultTheme) })
            )}
          </p>
        )}
        {current.fellBack && (
          <p className="theme-store-note" role="status">
            {t('profile.appearance.fellBack')}
          </p>
        )}
        {choose.isError && (
          <p className="theme-store-note" role="alert">
            {t('profile.appearance.saveError')}
          </p>
        )}

        <p className="theme-store-footer">{t('themeStore.footer')}</p>
      </div>

      {previewTheme && (
        <div className="theme-store-previewbar" role="status">
          <span className="theme-store-previewbar-text">
            {t('themeStore.previewing', { name: name(previewTheme) })}
          </span>
          <button
            type="button"
            className="theme-store-btn theme-store-btn-primary"
            disabled={choose.isPending}
            onClick={() => apply(previewTheme.id)}
          >
            {t('themeStore.apply')}
          </button>
          <button type="button" className="theme-store-btn theme-store-btn-outline" onClick={cancelPreview}>
            {t('themeStore.cancel')}
          </button>
        </div>
      )}
    </AppShell>
  )
}
