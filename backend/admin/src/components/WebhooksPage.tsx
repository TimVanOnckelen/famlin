import { Fragment, useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@famlin/ui/badge'
import { Button } from '@famlin/ui/button'
import { Card, CardContent } from '@famlin/ui/card'
import { Input } from '@famlin/ui/input'
import { PageHeader } from '@famlin/ui/common/page-header'
import { FormField } from '@famlin/ui/common/form-field'
import { SelectField } from '@famlin/ui/common/select-field'
import { StateMessage } from '@famlin/ui/common/state-message'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@famlin/ui/table'
import { api, ApiError, type Group, type Webhook, type WebhookDelivery } from '../api/client'
import { AdminModal } from './AdminModal'
import { CheckboxField } from './CheckboxField'
import { useAdminDialogs } from './AdminDialogs'
import { deliveryStatusKey, formatDuration, isKnownErrorCode } from '../lib/webhooks'

const ALL_FAMILIES = ''

function errorText(err: unknown, fallback: string) {
  return err instanceof Error ? err.message : fallback
}

function formatDate(iso: string, language: string) {
  return new Date(iso).toLocaleString(language)
}

// Shown exactly once: the server never returns the secret again.
function SecretDialog({ secret, onClose }: { secret: string; onClose: () => void }) {
  const { t } = useTranslation()
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(secret)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <AdminModal title={t('webhooks.secretTitle')} onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-sm font-semibold text-destructive" role="alert">
          {t('webhooks.secretWarning')}
        </p>
        <code className="block break-all rounded-md bg-muted p-3 text-sm select-all">{secret}</code>
        <p className="text-xs text-muted-foreground">{t('webhooks.secretHint')}</p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={() => void copy()}>
            {copied ? t('webhooks.copied') : t('webhooks.copy')}
          </Button>
          <Button type="button" onClick={onClose}>
            {t('common.done')}
          </Button>
        </div>
      </div>
    </AdminModal>
  )
}

function WebhookForm({
  webhook,
  groups,
  allEvents,
  defaultGroupId,
  onClose,
  onSaved,
}: {
  webhook: Webhook | null
  groups: Group[]
  allEvents: string[]
  defaultGroupId: string
  onClose: () => void
  onSaved: (webhook: Webhook, secret?: string) => void
}) {
  const { t } = useTranslation()
  const [groupId, setGroupId] = useState(webhook?.groupId ?? defaultGroupId ?? groups[0]?.id ?? '')
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<string[]>(webhook?.events ?? [])
  const [enabled, setEnabled] = useState(webhook?.enabled ?? true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const toggleEvent = (id: string, on: boolean) =>
    setEvents((current) => (on ? [...current, id] : current.filter((e) => e !== id)))

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError('')
    if (events.length === 0) {
      setError(t('webhooks.noEventsError'))
      return
    }
    setBusy(true)
    try {
      if (webhook) {
        const body: { url?: string; events?: string[]; enabled?: boolean } = { events, enabled }
        if (url.trim()) body.url = url.trim()
        const res = await api.updateWebhook(webhook.id, body)
        onSaved(res.webhook, res.secret)
      } else {
        const res = await api.createWebhook({ groupId, url: url.trim(), events, enabled })
        onSaved(res.webhook, res.secret)
      }
    } catch (err) {
      setError(errorText(err, t('common.error')))
      setBusy(false)
    }
  }

  return (
    <AdminModal title={webhook ? t('webhooks.editTitle') : t('webhooks.createTitle')} onClose={onClose} busy={busy}>
      <form className="flex flex-col gap-4" onSubmit={(e) => void submit(e)}>
        {webhook ? (
          <p className="text-sm text-muted-foreground">
            {t('webhooks.familyFixed', { family: webhook.groupName, host: webhook.urlHost })}
          </p>
        ) : (
          <FormField label={t('webhooks.family')}>
            <SelectField
              aria-label={t('webhooks.family')}
              items={groups.map((g) => ({ value: g.id, label: g.name }))}
              value={groupId}
              onValueChange={setGroupId}
            />
          </FormField>
        )}
        <FormField
          label={t('webhooks.url')}
          htmlFor="webhook-url"
          hint={webhook ? t('webhooks.urlEditHint') : t('webhooks.urlHint')}
        >
          <Input
            id="webhook-url"
            type="url"
            value={url}
            required={!webhook}
            placeholder={webhook ? t('webhooks.urlKeepPlaceholder') : 'https://example.com/hooks/famlin'}
            onChange={(e) => setUrl(e.target.value)}
          />
        </FormField>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-bold">{t('webhooks.events')}</legend>
          {allEvents.map((id) => (
            <CheckboxField
              key={id}
              label={t(`webhooks.eventNames.${id}`, id)}
              checked={events.includes(id)}
              onChange={(on) => toggleEvent(id, on)}
            />
          ))}
        </fieldset>
        <CheckboxField
          label={t('webhooks.enabled')}
          hint={webhook?.disabledReason === 'auto' ? t('webhooks.reenableHint') : undefined}
          checked={enabled}
          onChange={setEnabled}
        />
        {error && (
          <StateMessage variant="error" className="error" role="alert">
            {error}
          </StateMessage>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? t('common.loading') : t('common.save')}
          </Button>
        </div>
      </form>
    </AdminModal>
  )
}

function DeliveryLog({ webhook }: { webhook: Webhook }) {
  const { t, i18n } = useTranslation()
  const [items, setItems] = useState<WebhookDelivery[]>([])
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [openPayload, setOpenPayload] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const page = await api.getWebhookDeliveries(webhook.id)
      setItems(page.items)
      setNextCursor(page.nextCursor)
    } catch (err) {
      setError(errorText(err, t('common.error')))
    } finally {
      setLoading(false)
    }
  }, [webhook.id, t])

  // Reload when a new delivery landed (the webhook's lastDelivery changes).
  useEffect(() => {
    void load()
  }, [load, webhook.lastDelivery?.at])

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return
    setLoadingMore(true)
    try {
      const page = await api.getWebhookDeliveries(webhook.id, { cursor: nextCursor })
      setItems((current) => [...current, ...page.items])
      setNextCursor(page.nextCursor)
    } catch (err) {
      setError(errorText(err, t('common.error')))
    } finally {
      setLoadingMore(false)
    }
  }

  if (loading) return <StateMessage variant="loading">{t('common.loading')}</StateMessage>

  return (
    <div className="border-t pt-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h4 className="text-sm font-extrabold">{t('webhooks.deliveries.title')}</h4>
        <Button variant="secondary" size="sm" onClick={() => void load()}>
          {t('webhooks.deliveries.refresh')}
        </Button>
      </div>
      {error && (
        <StateMessage variant="error" className="error" role="alert">
          {error}
        </StateMessage>
      )}
      {items.length === 0 && !error ? (
        <StateMessage>{t('webhooks.deliveries.none')}</StateMessage>
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>{t('webhooks.deliveries.time')}</TableHead>
              <TableHead>{t('webhooks.deliveries.event')}</TableHead>
              <TableHead>{t('webhooks.deliveries.attempt')}</TableHead>
              <TableHead>{t('webhooks.deliveries.status')}</TableHead>
              <TableHead>{t('webhooks.deliveries.http')}</TableHead>
              <TableHead>{t('webhooks.deliveries.duration')}</TableHead>
              <TableHead>{t('webhooks.deliveries.error')}</TableHead>
              <TableHead>{t('webhooks.deliveries.nextRetry')}</TableHead>
              <TableHead>
                <span className="sr-only">{t('webhooks.deliveries.payload')}</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((d) => {
              const statusKey = deliveryStatusKey(d)
              const open = openPayload === d.id
              return (
                <Fragment key={d.id}>
                  <TableRow>
                    <TableCell data-label={t('webhooks.deliveries.time')} className="text-sm text-muted-foreground">
                      {formatDate(d.createdAt, i18n.language)}
                    </TableCell>
                    <TableCell data-label={t('webhooks.deliveries.event')}>
                      {t(`webhooks.eventNames.${d.event}`, d.event)}
                    </TableCell>
                    <TableCell data-label={t('webhooks.deliveries.attempt')}>{d.attempt}</TableCell>
                    <TableCell data-label={t('webhooks.deliveries.status')}>
                      <Badge
                        variant={
                          statusKey === 'success' ? 'success' : statusKey === 'failed' ? 'destructive' : 'secondary'
                        }
                      >
                        {t(`webhooks.deliveries.statuses.${statusKey}`)}
                      </Badge>
                    </TableCell>
                    <TableCell data-label={t('webhooks.deliveries.http')}>{d.httpStatus ?? '—'}</TableCell>
                    <TableCell data-label={t('webhooks.deliveries.duration')}>{formatDuration(d.durationMs)}</TableCell>
                    <TableCell data-label={t('webhooks.deliveries.error')} className="max-w-56 whitespace-normal">
                      {d.errorCode
                        ? isKnownErrorCode(d.errorCode)
                          ? t(`webhooks.deliveries.errors.${d.errorCode}`)
                          : d.errorCode
                        : '—'}
                    </TableCell>
                    <TableCell
                      data-label={t('webhooks.deliveries.nextRetry')}
                      className="text-sm text-muted-foreground"
                    >
                      {d.nextAttemptAt ? formatDate(d.nextAttemptAt, i18n.language) : '—'}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        aria-expanded={open}
                        onClick={() => setOpenPayload(open ? null : d.id)}
                      >
                        {open ? t('webhooks.deliveries.hidePayload') : t('webhooks.deliveries.showPayload')}
                      </Button>
                    </TableCell>
                  </TableRow>
                  {open && (
                    <TableRow>
                      <TableCell colSpan={9}>
                        <pre className="max-h-64 overflow-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap break-all">
                          {JSON.stringify(d.payload, null, 2)}
                        </pre>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              )
            })}
          </TableBody>
        </Table>
      )}
      {nextCursor && (
        <div className="flex justify-center p-3">
          <Button variant="secondary" disabled={loadingMore} onClick={() => void loadMore()}>
            {loadingMore ? t('common.loading') : t('common.loadMore')}
          </Button>
        </div>
      )}
    </div>
  )
}

export function WebhooksPage() {
  const { t, i18n } = useTranslation()
  const dialogs = useAdminDialogs()
  const [webhooks, setWebhooks] = useState<Webhook[]>([])
  const [groups, setGroups] = useState<Group[]>([])
  const [allEvents, setAllEvents] = useState<string[]>([])
  const [filter, setFilter] = useState(ALL_FAMILIES)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [form, setForm] = useState<{ webhook: Webhook | null } | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [logOpen, setLogOpen] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    setError('')
    try {
      const [list, g, events] = await Promise.all([
        api.getWebhooks(filter || undefined),
        api.getGroups(),
        api.getWebhookEvents(),
      ])
      setWebhooks(list.items)
      setGroups(g)
      setAllEvents(events.items)
    } catch (err) {
      setError(errorText(err, t('common.error')))
    } finally {
      setLoading(false)
    }
  }, [filter, t])

  useEffect(() => {
    void load()
  }, [load])

  const replace = (webhook: Webhook) =>
    setWebhooks((current) => current.map((w) => (w.id === webhook.id ? webhook : w)))

  const guarded = async (id: string, action: () => Promise<void>) => {
    setBusyId(id)
    try {
      await action()
    } catch (err) {
      await dialogs.showMessage(errorText(err, t('common.error')))
    } finally {
      setBusyId(null)
    }
  }

  const toggleEnabled = (w: Webhook) =>
    guarded(w.id, async () => {
      const res = await api.updateWebhook(w.id, { enabled: !w.enabled })
      replace(res.webhook)
    })

  const sendTest = (w: Webhook) =>
    guarded(w.id, async () => {
      try {
        await api.testWebhook(w.id)
      } catch (err) {
        if (err instanceof ApiError && err.status === 409) {
          await dialogs.showMessage(t('webhooks.testDisabled'))
          return
        }
        throw err
      }
      setLogOpen(w.id)
      await dialogs.showMessage(t('webhooks.testQueued'))
    })

  const rotate = async (w: Webhook) => {
    if (!(await dialogs.confirmAction(t('webhooks.rotateConfirm', { host: w.urlHost })))) return
    await guarded(w.id, async () => {
      const res = await api.rotateWebhookSecret(w.id)
      replace(res.webhook)
      setSecret(res.secret)
    })
  }

  const remove = async (w: Webhook) => {
    if (!(await dialogs.confirmAction(t('webhooks.deleteConfirm', { host: w.urlHost, family: w.groupName })))) return
    await guarded(w.id, async () => {
      await api.deleteWebhook(w.id)
      setWebhooks((current) => current.filter((x) => x.id !== w.id))
    })
  }

  const filterItems = useMemo(
    () => [
      { value: ALL_FAMILIES, label: t('webhooks.allFamilies') },
      ...groups.map((g) => ({ value: g.id, label: g.name })),
    ],
    [groups, t]
  )

  return (
    <>
      <PageHeader
        title={t('webhooks.title')}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {groups.length > 1 && (
              <SelectField
                aria-label={t('webhooks.filterFamily')}
                className="w-48"
                items={filterItems}
                value={filter}
                onValueChange={(value) => {
                  setLoading(true)
                  setFilter(value)
                }}
              />
            )}
            <Button disabled={groups.length === 0} onClick={() => setForm({ webhook: null })}>
              {t('webhooks.add')}
            </Button>
          </div>
        }
      />
      <p className="md-hint">{t('webhooks.description')}</p>

      {error && (
        <StateMessage variant="error" className="error" role="alert">
          {error}{' '}
          <Button variant="secondary" className="secondary" onClick={() => void load()}>
            {t('common.retry')}
          </Button>
        </StateMessage>
      )}

      {loading ? (
        <StateMessage variant="loading">{t('common.loading')}</StateMessage>
      ) : webhooks.length === 0 && !error ? (
        <StateMessage>{t('webhooks.none')}</StateMessage>
      ) : (
        <div className="flex flex-col gap-4">
          {webhooks.map((w) => {
            const autoDisabled = !w.enabled && w.disabledReason === 'auto'
            return (
              <Card key={w.id} className="shadow-sm">
                <CardContent className="flex flex-col gap-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="break-all text-base font-extrabold">{w.urlHost}</span>
                        {w.enabled ? (
                          <Badge variant="success">{t('webhooks.stateEnabled')}</Badge>
                        ) : autoDisabled ? (
                          <Badge variant="destructive">{t('webhooks.stateAutoDisabled')}</Badge>
                        ) : (
                          <Badge variant="outline">{t('webhooks.stateDisabled')}</Badge>
                        )}
                      </div>
                      <p className="text-sm text-muted-foreground">{w.groupName}</p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={busyId === w.id}
                        onClick={() => void toggleEnabled(w)}
                      >
                        {w.enabled
                          ? t('webhooks.disable')
                          : autoDisabled
                            ? t('webhooks.reenable')
                            : t('webhooks.enable')}
                      </Button>
                      <Button variant="secondary" size="sm" disabled={busyId === w.id} onClick={() => void sendTest(w)}>
                        {t('webhooks.sendTest')}
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => setForm({ webhook: w })}>
                        {t('common.edit')}
                      </Button>
                      <Button variant="secondary" size="sm" disabled={busyId === w.id} onClick={() => void rotate(w)}>
                        {t('webhooks.rotateSecret')}
                      </Button>
                      <Button variant="destructive" size="sm" disabled={busyId === w.id} onClick={() => void remove(w)}>
                        {t('common.delete')}
                      </Button>
                    </div>
                  </div>

                  {autoDisabled && (
                    <StateMessage variant="error" className="error" role="alert">
                      {t('webhooks.autoDisabledExplanation', { count: w.consecutiveFailures })}
                    </StateMessage>
                  )}

                  <div className="flex flex-wrap gap-1.5">
                    {w.events.map((id) => (
                      <Badge key={id} variant="outline">
                        {t(`webhooks.eventNames.${id}`, id)}
                      </Badge>
                    ))}
                  </div>

                  <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
                    <div className="flex gap-2">
                      <dt className="font-bold">{t('webhooks.consecutiveFailures')}</dt>
                      <dd>{w.consecutiveFailures}</dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="font-bold">{t('webhooks.lastDelivery')}</dt>
                      <dd>
                        {w.lastDelivery ? (
                          <>
                            {w.lastDelivery.status === 'success' ? t('webhooks.lastSuccess') : t('webhooks.lastFailed')}
                            {w.lastDelivery.httpStatus !== null && ` (HTTP ${w.lastDelivery.httpStatus})`} —{' '}
                            {formatDate(w.lastDelivery.at, i18n.language)}
                          </>
                        ) : (
                          <span className="text-muted-foreground">{t('webhooks.never')}</span>
                        )}
                      </dd>
                    </div>
                  </dl>

                  <div>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-expanded={logOpen === w.id}
                      onClick={() => setLogOpen(logOpen === w.id ? null : w.id)}
                    >
                      {logOpen === w.id ? t('webhooks.hideLog') : t('webhooks.showLog')}
                    </Button>
                  </div>
                  {logOpen === w.id && <DeliveryLog webhook={w} />}
                </CardContent>
              </Card>
            )
          })}
        </div>
      )}

      {form && (
        <WebhookForm
          webhook={form.webhook}
          groups={groups}
          allEvents={allEvents}
          defaultGroupId={filter}
          onClose={() => setForm(null)}
          onSaved={(saved, newSecret) => {
            setForm(null)
            if (newSecret) setSecret(newSecret)
            void load().then(() => replace(saved))
          }}
        />
      )}
      {secret && <SecretDialog secret={secret} onClose={() => setSecret(null)} />}
    </>
  )
}
