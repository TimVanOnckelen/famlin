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
import { api, ApiError, type AdminThemes } from '../api/client'
import { CheckboxField } from './CheckboxField'
import { Icon } from './Icon'
import { ThemeCatalogs } from './ThemeCatalogs'
import {
  ALWAYS_OFFERED_THEME,
  buildSaveBody,
  localizedText,
  normalizeChoice,
  sameChoice,
  themeErrorKey,
  toggleOffered,
  type ThemesChoice,
} from '../lib/themes'

// Which themes members may pick, and which one is the server default. The
// admin UI itself is never themed.
export function ThemesPage() {
  const { t, i18n } = useTranslation()
  const [data, setData] = useState<AdminThemes | null>(null)
  const [saved, setSaved] = useState<ThemesChoice | null>(null)
  const [choice, setChoice] = useState<ThemesChoice | null>(null)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [saving, setSaving] = useState(false)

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

  return (
    <>
      <form onSubmit={(e) => void submit(e)}>
        <PageHeader title={t('themes.title')} />
        <p className="md-hint">{t('themes.description')}</p>

        <SectionCard title={t('themes.availableTitle')} description={t('themes.offeredLabel')}>
          <div className="flex flex-col gap-4">
            {data.available.map((theme) => {
              const locked = theme.id === ALWAYS_OFFERED_THEME
              const description = localizedText(theme.description, language, '')
              return (
                <div key={theme.id} className="flex flex-col gap-1" data-testid={`theme-${theme.id}`}>
                  <CheckboxField
                    label={
                      <span className="flex flex-wrap items-center gap-2">
                        <strong>{nameOf(theme.id)}</strong>
                        {theme.source === 'catalog' && <Badge variant="accent">{t('themes.catalogs.community')}</Badge>}
                        {theme.tags.map((tag) => (
                          <Badge key={tag} variant="secondary">
                            {tag}
                          </Badge>
                        ))}
                      </span>
                    }
                    hint={locked ? `${description} ${t('themes.alwaysOffered')}`.trim() : description}
                    checked={locked || choice.offered.includes(theme.id)}
                    disabled={locked}
                    onChange={(checked) => update(toggleOffered(choice, theme.id, checked))}
                  />
                </div>
              )
            })}
          </div>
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
                <Button type="submit" disabled={saving || !dirty}>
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
      </form>

      <ThemeCatalogs onThemesChanged={refreshAvailable} />
    </>
  )
}
