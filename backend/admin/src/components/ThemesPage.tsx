import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@famlin/ui/badge'
import { Button } from '@famlin/ui/button'
import { PageHeader } from '@famlin/ui/common/page-header'
import { SectionCard } from '@famlin/ui/common/section-card'
import { FormField } from '@famlin/ui/common/form-field'
import { SelectField } from '@famlin/ui/common/select-field'
import { SaveBar } from '@famlin/ui/common/save-bar'
import { StateMessage } from '@famlin/ui/common/state-message'
import { Checkbox } from '@famlin/ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@famlin/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@famlin/ui/tabs'
import { api, ApiError, type AdminThemes } from '../api/client'
import { Icon } from './Icon'
import { ThemeCatalogs, type CatalogsSummary } from './ThemeCatalogs'
import { ShowAllButton, ThemeListToolbar } from './ThemeListToolbar'
import {
  ALWAYS_OFFERED_THEME,
  THEME_LIST_PAGE,
  buildSaveBody,
  filterAvailableThemes,
  localizedText,
  normalizeChoice,
  sameChoice,
  setOfferedMany,
  themeErrorKey,
  toggleOffered,
  type OfferedFilter,
  type ThemesChoice,
} from '../lib/themes'

const FORM_ID = 'themes-offer-form'
const OFFERED_FILTERS: OfferedFilter[] = ['all', 'offered', 'notOffered', 'community', 'builtin']

// Which themes members may pick, and which one is the server default (tab
// "On this server"), and the catalogs themes are installed from (tab
// "Catalogs"). Both lists can grow long, so each has a search, a filter and
// shows the first THEME_LIST_PAGE rows until "Show all". The admin UI itself
// is never themed.
export function ThemesPage() {
  const { t, i18n } = useTranslation()
  const [data, setData] = useState<AdminThemes | null>(null)
  const [saved, setSaved] = useState<ThemesChoice | null>(null)
  const [choice, setChoice] = useState<ThemesChoice | null>(null)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [tab, setTab] = useState('server')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<OfferedFilter>('all')
  const [showAll, setShowAll] = useState(false)
  const [catalogsSummary, setCatalogsSummary] = useState<CatalogsSummary | null>(null)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const result = await api.getThemes()
      const initial = normalizeChoice({ offered: result.offered, default: result.default })
      setData(result)
      setSaved(initial)
      setChoice(initial)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  // After a theme was installed, updated or removed: refresh the list and
  // the saved offering (removing drops the theme from it server-side) without
  // throwing away unsaved ticks.
  const refreshAvailable = useCallback(async () => {
    try {
      const result = await api.getThemes()
      const server = normalizeChoice({ offered: result.offered, default: result.default })
      const ids = new Set(result.available.map((x) => x.id))
      setData(result)
      setChoice((prev) => {
        if (!prev || !saved || sameChoice(prev, saved)) return server
        return normalizeChoice({
          offered: prev.offered.filter((id) => ids.has(id)),
          default: ids.has(prev.default) ? prev.default : ALWAYS_OFFERED_THEME,
        })
      })
      setSaved(server)
    } catch {
      // The list stays as it was; a reload will show the current state.
    }
  }, [saved])

  const dirty = useMemo(() => (choice && saved ? !sameChoice(choice, saved) : false), [choice, saved])

  if (loadError) {
    return (
      <>
        <PageHeader title={t('themes.title')} />
        <StateMessage variant="error" className="error" role="alert">
          {loadError}{' '}
          <Button variant="secondary" className="secondary" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      </>
    )
  }
  if (!data || !choice) {
    return (
      <StateMessage variant="loading" className="loading">
        {t('common.loading')}
      </StateMessage>
    )
  }

  const language = i18n.language
  const nameOf = (id: string) => {
    const theme = data.available.find((x) => x.id === id)
    return theme ? localizedText(theme.name, language, id) : id
  }

  const update = (next: ThemesChoice) => {
    setChoice(next)
    setJustSaved(false)
    setSaveError('')
  }

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!data || !choice || !dirty) return
    setSaving(true)
    setSaveError('')
    try {
      const result = await api.updateThemes(
        buildSaveBody(
          choice,
          data.available.map((x) => x.id)
        )
      )
      const next = normalizeChoice({ offered: result.offered, default: result.default })
      setData(result)
      setSaved(next)
      setChoice(next)
      setJustSaved(true)
    } catch (err) {
      const key = err instanceof ApiError ? themeErrorKey(err.code) : null
      setSaveError(key ? t(`themes.errors.${key}`) : err instanceof Error ? err.message : t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  const offeredCount = data.available.filter(
    (theme) => theme.id === ALWAYS_OFFERED_THEME || choice.offered.includes(theme.id)
  ).length
  const matching = filterAvailableThemes(data.available, choice, search, filter)
  const shown = showAll ? matching : matching.slice(0, THEME_LIST_PAGE)
  const bulkIds = matching.map((theme) => theme.id).filter((id) => id !== ALWAYS_OFFERED_THEME)
  const allShownOffered = bulkIds.every((id) => choice.offered.includes(id))
  const noneShownOffered = bulkIds.every((id) => !choice.offered.includes(id))

  return (
    <>
      <PageHeader title={t('themes.title')} />
      <p className="md-hint">{t('themes.description')}</p>

      <Tabs value={tab} onValueChange={(value) => setTab(String(value))}>
        <TabsList variant="line" className="group-tabs" aria-label={t('themes.title')}>
          <TabsTrigger value="server">
            {t('themes.tabs.server')}
            <span className="tab-count">{data.available.length}</span>
          </TabsTrigger>
          <TabsTrigger value="catalogs">
            {t('themes.tabs.catalogs')}
            {catalogsSummary && <span className="tab-count">{catalogsSummary.themes}</span>}
            {catalogsSummary && catalogsSummary.updates > 0 && (
              <Badge variant="accent">{t('themes.catalogs.updatesCount', { count: catalogsSummary.updates })}</Badge>
            )}
          </TabsTrigger>
        </TabsList>

        {/* keepMounted: unsaved ticks and the catalogs' state survive switching tabs. */}
        <TabsContent value="server" keepMounted>
          <form id={FORM_ID} onSubmit={(e) => void submit(e)}>
            <SectionCard title={t('themes.availableTitle')} description={t('themes.offeredLabel')}>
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
                filters={OFFERED_FILTERS.map((value) => ({ value, label: t(`themes.filters.${value}`) }))}
                filterLabel={t('themes.filterLabel')}
                summary={t('themes.summary', {
                  offered: offeredCount,
                  total: data.available.length,
                })}
                actions={
                  bulkIds.length > 1 && (
                    <>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={allShownOffered}
                        onClick={() => update(setOfferedMany(choice, bulkIds, true))}
                      >
                        {t('themes.offerShown')}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={noneShownOffered}
                        onClick={() => update(setOfferedMany(choice, bulkIds, false))}
                      >
                        {t('themes.unofferShown')}
                      </Button>
                    </>
                  )
                }
              />
              {matching.length === 0 ? (
                <StateMessage variant="empty" className="empty">
                  {t('themes.noMatch')}
                </StateMessage>
              ) : (
                <Table className="theme-table">
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-24">{t('themes.table.offered')}</TableHead>
                      <TableHead>{t('themes.table.theme')}</TableHead>
                      <TableHead className="hidden md:table-cell">{t('themes.table.author')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {shown.map((theme) => {
                      const locked = theme.id === ALWAYS_OFFERED_THEME
                      const name = nameOf(theme.id)
                      const description = localizedText(theme.description, language, '')
                      const checkboxId = `theme-offer-${theme.id}`
                      return (
                        <TableRow key={theme.id} data-testid={`theme-${theme.id}`}>
                          <TableCell>
                            <Checkbox
                              id={checkboxId}
                              aria-label={t('themes.offerNamed', { name })}
                              checked={locked || choice.offered.includes(theme.id)}
                              disabled={locked}
                              onCheckedChange={(checked) => update(toggleOffered(choice, theme.id, checked))}
                            />
                          </TableCell>
                          <TableCell className="theme-table-main">
                            <div className="theme-table-title">
                              <label htmlFor={checkboxId}>
                                <strong>{name}</strong>
                              </label>
                              {theme.id === choice.default && (
                                <Badge variant="success">{t('themes.defaultBadge')}</Badge>
                              )}
                              {theme.source === 'catalog' && (
                                <Badge variant="accent">{t('themes.catalogs.community')}</Badge>
                              )}
                              {theme.tags.map((tag) => (
                                <Badge key={tag} variant="secondary">
                                  {tag}
                                </Badge>
                              ))}
                            </div>
                            <span className="theme-table-description" title={description}>
                              {locked ? `${description} ${t('themes.alwaysOffered')}`.trim() : description}
                            </span>
                          </TableCell>
                          <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                            {theme.author?.name ?? ''}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              )}
              {!showAll && <ShowAllButton total={matching.length} onClick={() => setShowAll(true)} />}
            </SectionCard>

            <SectionCard title={t('themes.defaultTitle')}>
              <FormField label={t('themes.defaultLabel')} hint={t('themes.defaultHint')}>
                <SelectField
                  aria-label={t('themes.defaultLabel')}
                  items={choice.offered.map((id) => ({ value: id, label: nameOf(id) }))}
                  value={choice.default}
                  onValueChange={(value) => update({ ...choice, default: value })}
                />
              </FormField>
            </SectionCard>
          </form>
        </TabsContent>

        <TabsContent value="catalogs" keepMounted>
          <ThemeCatalogs onThemesChanged={refreshAvailable} onSummary={setCatalogsSummary} />
        </TabsContent>
      </Tabs>

      {/* Outside the tabs (and the form, via form=) so unsaved changes stay visible on either tab. */}
      {(dirty || justSaved || saveError) && (
        <SaveBar
          actions={
            <>
              {dirty && (
                <Button
                  variant="secondary"
                  type="button"
                  className="secondary"
                  disabled={saving}
                  onClick={() => saved && update(saved)}
                >
                  {t('serverSettings.discard')}
                </Button>
              )}
              <Button type="submit" form={FORM_ID} disabled={saving || !dirty}>
                {saving ? t('serverSettings.saving') : t('serverSettings.saveSettings')}
              </Button>
            </>
          }
        >
          <span
            className={`save-bar-msg${saveError ? ' err' : justSaved ? ' ok' : ''}`}
            role={saveError ? 'alert' : 'status'}
          >
            {saveError ? (
              saveError
            ) : justSaved ? (
              <>
                <Icon name="check" size={15} /> {t('serverSettings.saved')}
              </>
            ) : (
              t('serverSettings.unsavedChanges')
            )}
          </span>
        </SaveBar>
      )}
    </>
  )
}
