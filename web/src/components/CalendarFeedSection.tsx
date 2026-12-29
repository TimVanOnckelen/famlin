import { ConfirmDialog } from '@famlin/ui/common/confirm-dialog'
import { StateMessage } from '@famlin/ui/common/state-message'
import { Input } from '@famlin/ui/input'
import { Button, buttonVariants } from '@famlin/ui/button'
import { SectionCard } from '@famlin/ui/common/section-card'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  createCalendarFeed,
  fetchCalendarFeed,
  revokeCalendarFeed,
  serverSupports,
  CreatedCalendarFeed,
  ServerInfo,
} from '@famlin/api-client'
import { Icon } from '@/components/Icon'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import './CalendarFeedSection.css'

export const CALENDAR_FEED_QUERY_KEY = ['calendar-feed'] as const

// Personal iCal subscription of the member's family events (issue #499).
// The server stores only a hash of the feed's secret, so the URL is visible
// exactly once — right after it's created or regenerated, the same
// show-once pattern as ApiTokensModal. `calendarFeed` postdates the
// server's `features` list, so an older server reports it 'unsupported' and
// the section stays hidden (never a request that would only 404).
export function CalendarFeedSection({ serverInfo }: { serverInfo: ServerInfo | null | undefined }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const supported = serverSupports(serverInfo, 'calendarFeed')
  // Only set in this page session: the moment the URL can be shown.
  const [created, setCreated] = useState<CreatedCalendarFeed | null>(null)
  const { copied, copy, reset: resetCopied } = useCopyToClipboard()
  const urlInputRef = useRef<HTMLInputElement>(null)

  const statusQuery = useQuery({
    queryKey: CALENDAR_FEED_QUERY_KEY,
    queryFn: fetchCalendarFeed,
    enabled: supported,
  })

  const createMutation = useMutation({
    mutationFn: createCalendarFeed,
    onSuccess: (feed) => {
      setCreated(feed)
      resetCopied()
      // A later success clears the other action's stale error.
      revokeMutation.reset()
      queryClient.invalidateQueries({ queryKey: CALENDAR_FEED_QUERY_KEY })
    },
  })

  const revokeMutation = useMutation({
    mutationFn: revokeCalendarFeed,
    onSuccess: () => {
      setCreated(null)
      resetCopied()
      createMutation.reset()
      queryClient.invalidateQueries({ queryKey: CALENDAR_FEED_QUERY_KEY })
    },
  })

  const [action, setAction] = useState<'regenerate' | 'revoke' | null>(null)
  const busy = createMutation.isPending || revokeMutation.isPending
  if (!supported) return null

  const status = statusQuery.data
  const formatDate = (value: string) => new Date(value).toLocaleDateString(i18n.language)

  async function copyUrl() {
    if (!created) return
    // Clipboard access can be denied: select the text to copy by hand.
    if (!(await copy(created.url))) urlInputRef.current?.select()
  }

  const error = createMutation.isError
    ? t('calendarFeed.createFailed')
    : revokeMutation.isError
      ? t('calendarFeed.revokeFailed')
      : statusQuery.isError
        ? t('calendarFeed.loadFailed')
        : null

  return (
    <section>
      <SectionCard title={<h2>{t('calendarFeed.title')}</h2>}>
        <p className="profile-setting-desc">{t('calendarFeed.description')}</p>

        {error && (
          <StateMessage variant="error" className="p-0">
            {error}
          </StateMessage>
        )}

        {statusQuery.isLoading && <p className="profile-setting-desc">{t('common.loading')}</p>}

        {created && (
          <div className="calendar-feed-created" role="status">
            <label className="calendar-feed-url-label" htmlFor="calendar-feed-url">
              {t('calendarFeed.urlLabel')}
            </label>
            <div className="calendar-feed-url-row">
              <Input
                id="calendar-feed-url"
                ref={urlInputRef}
                className="calendar-feed-url"
                value={created.url}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button type="button" variant="secondary" onClick={copyUrl}>
                {copied ? t('calendarFeed.copied') : t('calendarFeed.copy')}
              </Button>
            </div>
            <p className="calendar-feed-warning">{t('calendarFeed.shownOnce')}</p>
            <a className={buttonVariants({ className: 'calendar-feed-open' })} href={created.webcalUrl}>
              <Icon name="calendar" size={16} />
              {t('calendarFeed.openInApp')}
            </a>
          </div>
        )}

        {status && !status.enabled && !created && (
          <Button type="button" onClick={() => createMutation.mutate()} disabled={createMutation.isPending}>
            <Icon name="calendar" size={16} />
            {createMutation.isPending ? t('common.loading') : t('calendarFeed.create')}
          </Button>
        )}

        {status?.enabled && (
          <>
            <div className="calendar-feed-meta">
              {status.createdAt && <span>{t('calendarFeed.createdAt', { date: formatDate(status.createdAt) })}</span>}
              <span>
                {status.lastUsedAt
                  ? t('calendarFeed.lastUsed', { date: formatDate(status.lastUsedAt) })
                  : t('calendarFeed.neverUsed')}
              </span>
            </div>
            <div className="calendar-feed-actions">
              <Button type="button" variant="secondary" onClick={() => setAction('regenerate')} disabled={busy}>
                {t('calendarFeed.regenerate')}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setAction('revoke')} disabled={busy}>
                {t('calendarFeed.revoke')}
              </Button>
            </div>
          </>
        )}

        <details className="calendar-feed-help">
          <summary>{t('calendarFeed.howTo')}</summary>
          <ul>
            <li>{t('calendarFeed.howToGoogle')}</li>
            <li>{t('calendarFeed.howToApple')}</li>
            <li>{t('calendarFeed.howToOutlook')}</li>
          </ul>
          <p className="profile-setting-desc">{t('calendarFeed.howToNote')}</p>
        </details>
        <ConfirmDialog
          open={action !== null}
          onOpenChange={(open) => {
            if (!open) setAction(null)
          }}
          title={t('calendarFeed.title')}
          description={t(action === 'regenerate' ? 'calendarFeed.regenerateConfirm' : 'calendarFeed.revokeConfirm')}
          confirmLabel={t(action === 'regenerate' ? 'calendarFeed.regenerate' : 'calendarFeed.revoke')}
          cancelLabel={t('common.cancel')}
          busy={busy}
          onConfirm={() => {
            if (!action || busy) return
            const mutation = action === 'regenerate' ? createMutation : revokeMutation
            mutation.mutate(undefined, { onSettled: () => setAction(null) })
          }}
        />
      </SectionCard>
    </section>
  )
}
