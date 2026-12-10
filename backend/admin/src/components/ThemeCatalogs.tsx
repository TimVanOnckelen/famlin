import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@famlin/ui/badge'
import { Button } from '@famlin/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@famlin/ui/dialog'
import { Input } from '@famlin/ui/input'
import { SectionCard } from '@famlin/ui/common/section-card'
import { FormField } from '@famlin/ui/common/form-field'
import { StateMessage } from '@famlin/ui/common/state-message'
import { themeAuthorUrl, type ThemeAuthor } from '@famlin/api-client'
import { api, ApiError, type AdminThemeCatalog, type CatalogTheme } from '../api/client'
import { useAdminDialogs } from './AdminDialogs'
import { ShowAllButton, ThemeListToolbar } from './ThemeListToolbar'
import {
  THEME_LIST_PAGE,
  catalogCounts,
  catalogErrorKey,
  filterCatalogThemes,
  type CatalogFilter,
  catalogStatus,
  catalogThemeAction,
  hasOfficialCatalog,
  OFFICIAL_THEME_CATALOG,
  catalogUpdateVersion,
  localizedText,
  parseCatalogRepo,
  stepScreenshot,
  tokenPatch,
} from '../lib/themes'

function errorText(err: unknown, t: (key: string) => string): string {
  const key = err instanceof ApiError ? catalogErrorKey(err.code) : null
  return key ? t(`themes.catalogs.errors.${key}`) : err instanceof Error ? err.message : t('common.error')
}

// A private repository's read-only token. Write-only: the server never sends
// it back, only whether one is saved.
function TokenField({
  id,
  value,
  onChange,
  label,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  label: string
}) {
  const { t } = useTranslation()
  return (
    <FormField label={label} htmlFor={id} hint={t('themes.catalogs.tokenHint')}>
      <Input
        id={id}
        type="password"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </FormField>
  )
}

// Loads a theme's screenshots with the admin's auth (an <img src> can't send
// it) as object URLs, revoked when the theme or the component goes away.
function useScreenshotUrls(catalogId: string, themeId: string, ns: number[]): (string | null)[] {
  const key = ns.join(',')
  const [urls, setUrls] = useState<(string | null)[]>([])
  useEffect(() => {
    setUrls([])
    let cancelled = false
    const made: string[] = []
    void Promise.all(
      key
        ? key.split(',').map((n) =>
            api
              .fetchThemeScreenshotObjectUrl(catalogId, themeId, Number(n))
              .then((url) => {
                if (url) made.push(url)
                return url
              })
              .catch(() => null)
          )
        : []
    ).then((result) => {
      if (cancelled) made.forEach((u) => URL.revokeObjectURL(u))
      else setUrls(result)
    })
    return () => {
      cancelled = true
      made.forEach((u) => URL.revokeObjectURL(u))
    }
  }, [catalogId, themeId, key])
  return urls
}

function ScreenshotRow({ catalogId, theme, name }: { catalogId: string; theme: CatalogTheme; name: string }) {
  const { t, i18n } = useTranslation()
  const shots = theme.screenshots ?? []
  const urls = useScreenshotUrls(
    catalogId,
    theme.id,
    shots.map((s) => s.n)
  )
  const [open, setOpen] = useState<number | null>(null)
  if (shots.length === 0) return null
  const altOf = (i: number) => localizedText(shots[i].alt, i18n.language, name)
  const current = open === null ? null : open
  return (
    <>
      <ul className="flex flex-wrap gap-1.5" aria-label={t('themes.catalogs.screenshots', { name })}>
        {shots.map((shot, i) => (
          <li key={shot.n}>
            {urls[i] ? (
              <button
                type="button"
                className="overflow-hidden rounded-md border"
                onClick={() => setOpen(i)}
                aria-label={t('themes.catalogs.screenshotOpen', { alt: altOf(i) })}
              >
                <img src={urls[i]!} alt={altOf(i)} className="h-12 w-auto object-cover" />
              </button>
            ) : (
              <div className="h-12 w-20 animate-pulse rounded-md border bg-muted" aria-hidden="true" />
            )}
          </li>
        ))}
      </ul>
      <Dialog open={current !== null} onOpenChange={(next) => !next && setOpen(null)}>
        <DialogContent className="max-w-4xl">
          <DialogHeader>
            <DialogTitle>{name}</DialogTitle>
            <DialogDescription>
              {current !== null &&
                t('themes.catalogs.screenshotCaption', {
                  alt: altOf(current),
                  n: current + 1,
                  total: shots.length,
                })}
            </DialogDescription>
          </DialogHeader>
          {current !== null && urls[current] && (
            <img src={urls[current]!} alt={altOf(current)} className="max-h-[70vh] w-full rounded-md object-contain" />
          )}
          {shots.length > 1 && current !== null && (
            <DialogFooter>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOpen(stepScreenshot(current, shots.length, -1))}
              >
                {t('themes.catalogs.screenshotPrevious')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => setOpen(stepScreenshot(current, shots.length, 1))}
              >
                {t('themes.catalogs.screenshotNext')}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

// "by <name>": a link to the author's GitHub profile when they gave one.
function AuthorLine({ author }: { author: ThemeAuthor }) {
  const { t } = useTranslation()
  const url = themeAuthorUrl(author)
  const [before = '', after = ''] = t('themes.catalogs.by', {
    name: '\u0001',
    interpolation: { escapeValue: false },
  }).split('\u0001')
  return (
    <span className="text-xs text-muted-foreground">
      {before}
      {url ? (
        <a className="underline" href={url} target="_blank" rel="noopener noreferrer nofollow">
          {author.name}
        </a>
      ) : (
        author.name
      )}
      {after}
    </span>
  )
}

const CATALOG_FILTERS: CatalogFilter[] = ['all', 'installed', 'updates', 'notInstalled']

function CatalogCard({
  catalog,
  onChanged,
  initiallyOpen,
}: {
  catalog: AdminThemeCatalog
  // Called after anything that can change which themes are installed.
  onChanged: (themesChanged: boolean) => Promise<void>
  // The theme list starts open when there is only one catalog.
  initiallyOpen: boolean
}) {
  const { t, i18n } = useTranslation()
  const dialogs = useAdminDialogs()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [token, setToken] = useState('')
  const [open, setOpen] = useState(initiallyOpen)
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<CatalogFilter>('all')
  const [showAll, setShowAll] = useState(false)
  const status = catalogStatus(catalog)
  const counts = catalogCounts(catalog.themes)
  const matching = filterCatalogThemes(catalog.themes, search, filter)
  const shown = showAll ? matching : matching.slice(0, THEME_LIST_PAGE)
  const listId = `catalog-themes-${catalog.id}`
  const language = i18n.language

  const run = async (key: string, action: () => Promise<void>, themesChanged: boolean) => {
    setBusy(key)
    setError('')
    try {
      await action()
      await onChanged(themesChanged)
    } catch (err) {
      setError(errorText(err, t))
      // A failed refresh still updates lastError on the server.
      await onChanged(false).catch(() => {})
    } finally {
      setBusy(null)
    }
  }

  const remove = async () => {
    if (
      !(await dialogs.confirmAction(
        t('themes.catalogs.removeCatalogConfirm', { repo: `${catalog.owner}/${catalog.repo}` })
      ))
    )
      return
    await run('remove', () => api.deleteThemeCatalog(catalog.id), false)
  }

  const saveToken = async (event: FormEvent) => {
    event.preventDefault()
    const body = tokenPatch(token)
    if (!('token' in body)) return
    await run('token', () => api.updateThemeCatalog(catalog.id, body).then(() => undefined), false)
    setToken('')
    setReplacing(false)
  }

  const removeToken = async () => {
    if (!(await dialogs.confirmAction(t('themes.catalogs.removeTokenConfirm')))) return
    await run('token', () => api.updateThemeCatalog(catalog.id, tokenPatch(null)).then(() => undefined), false)
  }

  const removeTheme = async (theme: CatalogTheme) => {
    const name = localizedText(theme.name, language, theme.id)
    if (!(await dialogs.confirmAction(t('themes.catalogs.removeThemeConfirm', { name })))) return
    await run(`remove:${theme.id}`, () => api.removeInstalledTheme(theme.id), true)
  }

  return (
    <div className="flex flex-col gap-3 rounded-lg border p-4" data-testid={`catalog-${catalog.id}`}>
      <div className="flex flex-wrap items-center gap-2">
        <strong>
          {catalog.owner}/{catalog.repo}
        </strong>
        <Badge variant={status === 'error' ? 'destructive' : status === 'ok' ? 'success' : 'secondary'}>
          {t(`themes.catalogs.status.${status}`)}
        </Badge>
        {catalog.latestRelease && <Badge variant="outline">{catalog.latestRelease}</Badge>}
        <span className="text-sm text-muted-foreground">
          {t('themes.catalogs.counts', { total: counts.total, installed: counts.installed })}
        </span>
        {counts.updates > 0 && (
          <Badge variant="accent">{t('themes.catalogs.updatesCount', { count: counts.updates })}</Badge>
        )}
        <span className="flex-1" />
        <Button
          type="button"
          variant="secondary"
          disabled={busy !== null}
          onClick={() => void run('refresh', () => api.refreshThemeCatalog(catalog.id).then(() => undefined), false)}
        >
          {busy === 'refresh' ? t('themes.catalogs.refreshing') : t('themes.catalogs.refresh')}
        </Button>
        <Button type="button" variant="destructive" disabled={busy !== null} onClick={() => void remove()}>
          {t('themes.catalogs.removeCatalog')}
        </Button>
      </div>

      <p className="text-xs text-muted-foreground">
        {catalog.lastCheckedAt
          ? t('themes.catalogs.lastChecked', { date: new Date(catalog.lastCheckedAt).toLocaleString(language) })
          : t('themes.catalogs.neverChecked')}
      </p>
      {catalog.lastError && (
        <p className="text-sm font-medium text-destructive" role="alert">
          {catalogErrorKey(catalog.lastError)
            ? t(`themes.catalogs.errors.${catalogErrorKey(catalog.lastError)}`)
            : t('themes.catalogs.errors.unknown')}
        </p>
      )}
      {error && (
        <p className="text-sm font-medium text-destructive" role="alert">
          {error}
        </p>
      )}

      <div className="flex flex-col gap-2" data-testid={`catalog-token-${catalog.id}`}>
        {catalog.tokenSet && !replacing ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="secondary">{t('themes.catalogs.tokenSaved')}</Badge>
            <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => setReplacing(true)}>
              {t('themes.catalogs.replaceToken')}
            </Button>
            <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => void removeToken()}>
              {t('themes.catalogs.removeToken')}
            </Button>
          </div>
        ) : (
          (catalog.tokenSet || replacing) && (
            <form onSubmit={(e) => void saveToken(e)} className="flex flex-col gap-2">
              <TokenField
                id={`catalog-token-input-${catalog.id}`}
                label={t('themes.catalogs.tokenLabel')}
                value={token}
                onChange={setToken}
              />
              <div className="flex gap-2">
                <Button type="submit" disabled={busy !== null || !token.trim()}>
                  {t('themes.catalogs.saveToken')}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setReplacing(false)
                    setToken('')
                  }}
                >
                  {t('common.cancel')}
                </Button>
              </div>
            </form>
          )
        )}
        {!catalog.tokenSet && !replacing && (
          <div>
            <Button type="button" variant="secondary" disabled={busy !== null} onClick={() => setReplacing(true)}>
              {t('themes.catalogs.addToken')}
            </Button>
          </div>
        )}
      </div>

      {catalog.themes.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen((v) => !v)}
          >
            {open ? t('themes.catalogs.hideThemes') : t('themes.catalogs.showThemes', { count: counts.total })}
          </Button>
        </div>
      )}
      {open && catalog.themes.length > 0 && (
        <ThemeListToolbar
          search={search}
          onSearch={(value) => {
            setSearch(value)
            setShowAll(false)
          }}
          searchLabel={t('themes.searchPlaceholder')}
          filter={filter}
          onFilter={(value) => {
            setFilter(value)
            setShowAll(false)
          }}
          filters={CATALOG_FILTERS.map((value) => ({ value, label: t(`themes.catalogs.filters.${value}`) }))}
          filterLabel={t('themes.filterLabel')}
          summary={t('themes.shownOf', { shown: matching.length, total: counts.total })}
        />
      )}
      {catalog.themes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('themes.catalogs.noThemes')}</p>
      ) : !open ? null : matching.length === 0 ? (
        <StateMessage variant="empty" className="empty">
          {t('themes.noMatch')}
        </StateMessage>
      ) : (
        <ul className="catalog-theme-list" id={listId}>
          {shown.map((theme) => {
            const action = catalogThemeAction(theme)
            const name = localizedText(theme.name, language, theme.id)
            return (
              <li key={theme.id} className="catalog-theme-row" data-testid={`catalog-theme-${theme.id}`}>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="flex flex-wrap items-center gap-2">
                    <strong>{name}</strong>
                    <Badge variant="outline">{theme.version}</Badge>
                    {theme.installedVersion && (
                      <Badge variant="success">
                        {t('themes.catalogs.installedVersion', { version: theme.installedVersion })}
                      </Badge>
                    )}
                  </span>
                  {theme.author && <AuthorLine author={theme.author} />}
                  <span className="theme-table-description" title={localizedText(theme.description, language, '')}>
                    {localizedText(theme.description, language, '')}
                  </span>
                </div>
                <ScreenshotRow catalogId={catalog.id} theme={theme} name={name} />
                {action === 'install' && (
                  <Button
                    type="button"
                    disabled={busy !== null}
                    onClick={() =>
                      void run(
                        `install:${theme.id}`,
                        () => api.installTheme({ catalogId: catalog.id, themeId: theme.id }),
                        true
                      )
                    }
                  >
                    {t('themes.catalogs.install')}
                  </Button>
                )}
                {action === 'update' && (
                  <Button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => void run(`update:${theme.id}`, () => api.updateInstalledTheme(theme.id), true)}
                  >
                    {t('themes.catalogs.updateTo', { version: catalogUpdateVersion(theme) })}
                  </Button>
                )}
                {action !== 'install' && (
                  <Button
                    type="button"
                    variant="secondary"
                    disabled={busy !== null}
                    onClick={() => void removeTheme(theme)}
                  >
                    {t('themes.catalogs.removeTheme')}
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {open && !showAll && <ShowAllButton total={matching.length} onClick={() => setShowAll(true)} />}
    </div>
  )
}

// Totals over every catalog, for the Catalogs tab's label.
export interface CatalogsSummary {
  themes: number
  updates: number
}

// Community themes: catalogs are GitHub repositories whose latest release
// lists themes (tokens only, never code). Rendered outside the offered-themes
// form because it has forms of its own.
export function ThemeCatalogs({
  onThemesChanged,
  onSummary,
}: {
  onThemesChanged: () => Promise<void> | void
  onSummary?: (summary: CatalogsSummary) => void
}) {
  const { t } = useTranslation()
  const [catalogs, setCatalogs] = useState<AdminThemeCatalog[] | null>(null)
  // The add form folds away once there is a catalog.
  const [showAdd, setShowAdd] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [repo, setRepo] = useState('')
  const [token, setToken] = useState('')
  const [adding, setAdding] = useState(false)
  const [addError, setAddError] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      setCatalogs((await api.getThemeCatalogs()).items)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (!catalogs || !onSummary) return
    const all = catalogs.flatMap((c) => c.themes)
    onSummary({ themes: all.length, updates: catalogCounts(all).updates })
  }, [catalogs, onSummary])

  const changed = async (themesChanged: boolean) => {
    await load()
    if (themesChanged) await onThemesChanged()
  }

  const parsed = parseCatalogRepo(repo)

  async function addOfficial() {
    setAdding(true)
    setAddError('')
    try {
      await api.addThemeCatalog({ ...OFFICIAL_THEME_CATALOG })
      await load()
    } catch (err) {
      setAddError(errorText(err, t))
    } finally {
      setAdding(false)
    }
  }

  async function add(event: FormEvent) {
    event.preventDefault()
    if (!parsed) return
    setAdding(true)
    setAddError('')
    try {
      const body = { ...parsed, ...(token.trim() ? { token: token.trim() } : {}) }
      await api.addThemeCatalog(body)
      setRepo('')
      setToken('')
      setShowAdd(false)
      await load()
    } catch (err) {
      setAddError(errorText(err, t))
    } finally {
      setAdding(false)
    }
  }

  return (
    <SectionCard title={t('themes.catalogs.title')} description={t('themes.catalogs.description')}>
      {catalogs && !hasOfficialCatalog(catalogs) && (
        <div className="flex flex-col gap-2" data-testid="official-catalog">
          <p className="text-sm text-muted-foreground">{t('themes.catalogs.officialHint')}</p>
          <div>
            <Button type="button" disabled={adding} onClick={() => void addOfficial()}>
              {t('themes.catalogs.addOfficial')}
            </Button>
          </div>
        </div>
      )}
      {catalogs && catalogs.length > 0 && !showAdd ? (
        <div>
          <Button type="button" variant="secondary" onClick={() => setShowAdd(true)}>
            {t('themes.catalogs.addTitle')}
          </Button>
        </div>
      ) : (
        <form onSubmit={(e) => void add(e)} className="flex flex-col gap-3" aria-label={t('themes.catalogs.addTitle')}>
          <FormField
            label={t('themes.catalogs.repoLabel')}
            htmlFor="theme-catalog-repo"
            hint={t('themes.catalogs.repoHint')}
          >
            <Input
              id="theme-catalog-repo"
              value={repo}
              placeholder="owner/repo"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setRepo(e.target.value)}
            />
          </FormField>
          <TokenField
            id="theme-catalog-token"
            label={t('themes.catalogs.tokenLabel')}
            value={token}
            onChange={setToken}
          />
          {addError && (
            <p className="text-sm font-medium text-destructive" role="alert">
              {addError}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={adding || !parsed}>
              {adding ? t('themes.catalogs.adding') : t('themes.catalogs.add')}
            </Button>
            {catalogs && catalogs.length > 0 && (
              <Button type="button" variant="secondary" onClick={() => setShowAdd(false)}>
                {t('common.cancel')}
              </Button>
            )}
          </div>
        </form>
      )}

      {loadError ? (
        <StateMessage variant="error" className="error" role="alert">
          {loadError}{' '}
          <Button variant="secondary" className="secondary" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      ) : !catalogs ? (
        <StateMessage variant="loading" className="loading">
          {t('common.loading')}
        </StateMessage>
      ) : catalogs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('themes.catalogs.empty')}</p>
      ) : (
        catalogs.map((catalog) => (
          <CatalogCard key={catalog.id} catalog={catalog} onChanged={changed} initiallyOpen={catalogs.length === 1} />
        ))
      )}
    </SectionCard>
  )
}
