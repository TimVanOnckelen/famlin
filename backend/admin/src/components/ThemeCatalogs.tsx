import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@famlin/ui/badge'
import { Button } from '@famlin/ui/button'
import { Input } from '@famlin/ui/input'
import { SectionCard } from '@famlin/ui/common/section-card'
import { FormField } from '@famlin/ui/common/form-field'
import { StateMessage } from '@famlin/ui/common/state-message'
import { api, ApiError, type AdminThemeCatalog, type CatalogTheme } from '../api/client'
import { useAdminDialogs } from './AdminDialogs'
import {
  catalogErrorKey,
  catalogStatus,
  catalogThemeAction,
  catalogUpdateVersion,
  localizedText,
  parseCatalogRepo,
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

function CatalogCard({
  catalog,
  onChanged,
}: {
  catalog: AdminThemeCatalog
  // Called after anything that can change which themes are installed.
  onChanged: (themesChanged: boolean) => Promise<void>
}) {
  const { t, i18n } = useTranslation()
  const dialogs = useAdminDialogs()
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [replacing, setReplacing] = useState(false)
  const [token, setToken] = useState('')
  const status = catalogStatus(catalog)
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

      {catalog.themes.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('themes.catalogs.noThemes')}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {catalog.themes.map((theme) => {
            const action = catalogThemeAction(theme)
            const name = localizedText(theme.name, language, theme.id)
            return (
              <li
                key={theme.id}
                className="flex flex-wrap items-center gap-2"
                data-testid={`catalog-theme-${theme.id}`}
              >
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
                  <span className="text-xs text-muted-foreground">
                    {localizedText(theme.description, language, '')}
                  </span>
                </div>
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
    </div>
  )
}

// Community themes: catalogs are GitHub repositories whose latest release
// lists themes (tokens only, never code). Rendered outside the offered-themes
// form because it has forms of its own.
export function ThemeCatalogs({ onThemesChanged }: { onThemesChanged: () => Promise<void> | void }) {
  const { t } = useTranslation()
  const [catalogs, setCatalogs] = useState<AdminThemeCatalog[] | null>(null)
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

  const changed = async (themesChanged: boolean) => {
    await load()
    if (themesChanged) await onThemesChanged()
  }

  const parsed = parseCatalogRepo(repo)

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
      await load()
    } catch (err) {
      setAddError(errorText(err, t))
    } finally {
      setAdding(false)
    }
  }

  return (
    <SectionCard className="mt-4" title={t('themes.catalogs.title')} description={t('themes.catalogs.description')}>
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
        <div>
          <Button type="submit" disabled={adding || !parsed}>
            {adding ? t('themes.catalogs.adding') : t('themes.catalogs.add')}
          </Button>
        </div>
      </form>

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
        catalogs.map((catalog) => <CatalogCard key={catalog.id} catalog={catalog} onChanged={changed} />)
      )}
    </SectionCard>
  )
}
