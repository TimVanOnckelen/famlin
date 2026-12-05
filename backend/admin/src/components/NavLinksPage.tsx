import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import {
  Bookmark,
  BookOpen,
  Briefcase,
  Calendar,
  Camera,
  ExternalLink,
  Folder,
  Gift,
  Globe,
  Heart,
  House,
  Image,
  Link,
  Lock,
  Mail,
  MapPin,
  MessageSquare,
  Server,
  User,
  Users,
  Video,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@famlin/ui/button'
import { Input } from '@famlin/ui/input'
import { PageHeader } from '@famlin/ui/common/page-header'
import { SectionCard } from '@famlin/ui/common/section-card'
import { FormField, FormRow } from '@famlin/ui/common/form-field'
import { SelectField } from '@famlin/ui/common/select-field'
import { SaveBar } from '@famlin/ui/common/save-bar'
import { StateMessage } from '@famlin/ui/common/state-message'
import { api, type AdminNavLink } from '../api/client'
import type { Group } from '../types'
import { CheckboxField } from './CheckboxField'
import { Icon } from './Icon'
import { MAX_NAV_LINKS, NAV_LINK_ICONS, isWebUrl, linksValid, moveLink, newLink, sameLinks } from '../lib/navLinks'

// Lucide draws Feather's shapes, so the preview matches what members see.
const ICON_PREVIEWS: Record<(typeof NAV_LINK_ICONS)[number], LucideIcon> = {
  'external-link': ExternalLink,
  link: Link,
  mail: Mail,
  globe: Globe,
  folder: Folder,
  'book-open': BookOpen,
  calendar: Calendar,
  image: Image,
  camera: Camera,
  video: Video,
  users: Users,
  user: User,
  home: House,
  'map-pin': MapPin,
  gift: Gift,
  briefcase: Briefcase,
  server: Server,
  lock: Lock,
  heart: Heart,
  bookmark: Bookmark,
  'message-square': MessageSquare,
}

// Links to the family's other services (webmail, a family tree, ...), shown
// in the member web and mobile apps (issue #582).
export function NavLinksPage() {
  const { t } = useTranslation()
  const [groups, setGroups] = useState<Group[]>([])
  const [saved, setSaved] = useState<AdminNavLink[] | null>(null)
  const [links, setLinks] = useState<AdminNavLink[] | null>(null)
  const [loadError, setLoadError] = useState('')
  const [saveError, setSaveError] = useState('')
  const [justSaved, setJustSaved] = useState(false)
  const [saving, setSaving] = useState(false)

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const [result, allGroups] = await Promise.all([api.getNavLinks(), api.getGroups()])
      setGroups(allGroups)
      setSaved(result.links)
      setLinks(result.links)
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : t('common.error'))
    }
  }, [t])

  useEffect(() => {
    void load()
  }, [load])

  if (loadError) {
    return (
      <>
        <PageHeader title={t('navLinks.title')} />
        <StateMessage variant="error" className="error" role="alert">
          {loadError}{' '}
          <Button variant="secondary" className="secondary" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      </>
    )
  }
  if (!links || !saved) {
    return (
      <StateMessage variant="loading" className="loading">
        {t('common.loading')}
      </StateMessage>
    )
  }

  const dirty = !sameLinks(links, saved)
  const valid = linksValid(links)

  const update = (next: AdminNavLink[]) => {
    setLinks(next)
    setJustSaved(false)
    setSaveError('')
  }
  const patch = (index: number, change: Partial<AdminNavLink>) =>
    update(links.map((link, i) => (i === index ? { ...link, ...change } : link)))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!links || !dirty || !valid) return
    setSaving(true)
    setSaveError('')
    try {
      const result = await api.updateNavLinks(
        links.map((link) => ({ ...link, label: link.label.trim(), url: link.url.trim() }))
      )
      setSaved(result.links)
      setLinks(result.links)
      setJustSaved(true)
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : t('common.error'))
    } finally {
      setSaving(false)
    }
  }

  const iconItems = NAV_LINK_ICONS.map((name) => {
    const Preview = ICON_PREVIEWS[name]
    return {
      value: name,
      label: (
        <span className="flex items-center gap-2">
          <Preview size={16} aria-hidden="true" />
          {name}
        </span>
      ),
    }
  })
  const openInItems = [
    { value: 'browser', label: t('navLinks.openInBrowser') },
    { value: 'app', label: t('navLinks.openInApp') },
  ]

  return (
    <form onSubmit={(e) => void submit(e)}>
      <PageHeader title={t('navLinks.title')} />
      <p className="md-hint">{t('navLinks.description')}</p>

      {links.length === 0 && (
        <StateMessage variant="empty" className="empty">
          {t('navLinks.empty')}
        </StateMessage>
      )}

      {links.map((link, index) => {
        const urlError = link.url.trim() !== '' && !isWebUrl(link.url) ? t('navLinks.urlInvalid') : undefined
        return (
          <SectionCard
            key={link.id ?? `new-${index}`}
            title={link.label.trim() || t('navLinks.untitled')}
            badge={
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="secondary"
                  className="secondary"
                  aria-label={t('navLinks.moveUp')}
                  disabled={index === 0}
                  onClick={() => update(moveLink(links, index, -1))}
                >
                  <Icon name="chevron-up" />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="secondary"
                  aria-label={t('navLinks.moveDown')}
                  disabled={index === links.length - 1}
                  onClick={() => update(moveLink(links, index, 1))}
                >
                  <Icon name="chevron-down" />
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  className="secondary"
                  aria-label={t('navLinks.remove')}
                  onClick={() => update(links.filter((_, i) => i !== index))}
                >
                  <Icon name="trash" />
                </Button>
              </div>
            }
          >
            <div className="flex flex-col gap-4">
              <FormRow>
                <FormField label={t('navLinks.label')} htmlFor={`nav-label-${index}`} className="flex-1">
                  <Input
                    id={`nav-label-${index}`}
                    value={link.label}
                    maxLength={40}
                    required
                    onChange={(e) => patch(index, { label: e.target.value })}
                  />
                </FormField>
                <FormField label={t('navLinks.icon')} className="sm:w-48">
                  <SelectField
                    aria-label={t('navLinks.icon')}
                    items={iconItems}
                    value={link.icon}
                    onValueChange={(value) => patch(index, { icon: value })}
                  />
                </FormField>
              </FormRow>
              <FormRow>
                <FormField label={t('navLinks.url')} htmlFor={`nav-url-${index}`} error={urlError} className="flex-1">
                  <Input
                    id={`nav-url-${index}`}
                    type="url"
                    value={link.url}
                    required
                    onChange={(e) => patch(index, { url: e.target.value })}
                  />
                </FormField>
                <FormField label={t('navLinks.openIn')} className="sm:w-48">
                  <SelectField
                    aria-label={t('navLinks.openIn')}
                    items={openInItems}
                    value={link.openIn}
                    onValueChange={(value) => patch(index, { openIn: value as AdminNavLink['openIn'] })}
                  />
                </FormField>
              </FormRow>
              {groups.length > 0 && (
                <FormField label={t('navLinks.visibleTo')} hint={t('navLinks.visibleToHint')}>
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    {groups.map((group) => (
                      <CheckboxField
                        key={group.id}
                        label={group.name}
                        checked={link.groupIds.includes(group.id)}
                        onChange={(checked) =>
                          patch(index, {
                            groupIds: checked
                              ? [...link.groupIds, group.id]
                              : link.groupIds.filter((id) => id !== group.id),
                          })
                        }
                      />
                    ))}
                  </div>
                </FormField>
              )}
            </div>
          </SectionCard>
        )
      })}

      <Button
        type="button"
        variant="secondary"
        className="secondary"
        disabled={links.length >= MAX_NAV_LINKS}
        onClick={() => update([...links, newLink()])}
      >
        <Icon name="plus" /> {t('navLinks.add')}
      </Button>
      {links.length >= MAX_NAV_LINKS && <p className="md-hint">{t('navLinks.max', { max: MAX_NAV_LINKS })}</p>}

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
                  onClick={() => update(saved)}
                >
                  {t('serverSettings.discard')}
                </Button>
              )}
              <Button type="submit" disabled={saving || !dirty || !valid}>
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
  )
}
