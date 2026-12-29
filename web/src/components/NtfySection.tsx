import { StateMessage } from '@famlin/ui/common/state-message'
import { Input } from '@famlin/ui/input'
import { Button, buttonVariants } from '@famlin/ui/button'
import { SectionCard } from '@famlin/ui/common/section-card'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery } from '@tanstack/react-query'
import axios from 'axios'
import {
  fetchNtfyConfig,
  NTFY_TOPIC_PATTERN,
  ntfySubscribeLink,
  ntfyTopicFromBytes,
  ntfyServerHost,
  ntfyTopicUrl,
  sendNtfyTest,
  serverSupports,
  updateMe,
  ServerInfo,
  User,
} from '@famlin/api-client'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import './CalendarFeedSection.css'

export const NTFY_CONFIG_QUERY_KEY = ['ntfy-config'] as const

function randomTopic(): string {
  return ntfyTopicFromBytes(crypto.getRandomValues(new Uint8Array(20)))
}

// ntfy (server feature `ntfyNotifications`): the member picks a topic on the
// admin's ntfy server and subscribes to it in the ntfy app. Hidden on older
// servers and while the admin has it off.
export function NtfySection({
  user,
  serverInfo,
  onUserUpdated,
}: {
  user: User
  serverInfo: ServerInfo | null | undefined
  onUserUpdated: (user: User) => void
}) {
  const { t } = useTranslation()
  const supported = serverSupports(serverInfo, 'ntfyNotifications')
  const [draft, setDraft] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<'ok' | string | null>(null)
  const { copied, copy } = useCopyToClipboard()

  const configQuery = useQuery({ queryKey: NTFY_CONFIG_QUERY_KEY, queryFn: fetchNtfyConfig, enabled: supported })

  const saveTopic = useMutation({
    mutationFn: (ntfyTopic: string | null) => updateMe({ ntfyTopic }),
    onSuccess: (user) => {
      onUserUpdated(user)
      setDraft(null)
      setTestResult(null)
    },
  })

  const test = useMutation({
    mutationFn: sendNtfyTest,
    onSuccess: () => setTestResult('ok'),
    // The server's message is already translated (Accept-Language).
    onError: (error) => {
      const message = axios.isAxiosError(error) ? error.response?.data?.error : undefined
      setTestResult(typeof message === 'string' ? message : t('ntfy.testFailed'))
    },
  })

  const config = configQuery.data
  if (!supported || !config?.enabled || !config.serverUrl) return null

  const serverUrl = config.serverUrl
  const topic = user.ntfyTopic ?? null
  const editing = draft !== null
  const draftValid = draft !== null && NTFY_TOPIC_PATTERN.test(draft.trim())
  const appLink = topic ? ntfySubscribeLink(serverUrl, topic) : null

  return (
    <section>
      <SectionCard title={<h2>{t('ntfy.title')}</h2>}>
        <p className="profile-setting-desc">{t('ntfy.description', { host: ntfyServerHost(serverUrl) })}</p>

        {saveTopic.isError && (
          <StateMessage variant="error" className="p-0">
            {t('ntfy.saveFailed')}
          </StateMessage>
        )}

        {editing ? (
          <div className="calendar-feed-created">
            <label className="calendar-feed-url-label" htmlFor="ntfy-topic">
              {t('ntfy.topicLabel')}
            </label>
            <div className="calendar-feed-url-row">
              <Input
                id="ntfy-topic"
                className="calendar-feed-url"
                value={draft}
                maxLength={64}
                onChange={(e) => setDraft(e.target.value)}
                aria-invalid={!draftValid}
              />
              <Button type="button" variant="secondary" onClick={() => setDraft(randomTopic())}>
                {t('ntfy.randomTopic')}
              </Button>
            </div>
            <p className="profile-setting-desc">{t('ntfy.topicHint')}</p>
            <div className="calendar-feed-actions">
              <Button
                type="button"
                disabled={!draftValid || saveTopic.isPending}
                onClick={() => saveTopic.mutate(draft.trim())}
              >
                {saveTopic.isPending ? t('common.loading') : t('ntfy.save')}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setDraft(null)}>
                {t('common.cancel')}
              </Button>
            </div>
          </div>
        ) : topic ? (
          <>
            <div className="calendar-feed-created">
              <span className="calendar-feed-url-label">{t('ntfy.subscribeTo')}</span>
              <div className="calendar-feed-url-row">
                <Input
                  className="calendar-feed-url"
                  value={ntfyTopicUrl(serverUrl, topic)}
                  readOnly
                  aria-label={t('ntfy.topicLabel')}
                  onFocus={(e) => e.currentTarget.select()}
                />
                <Button type="button" variant="secondary" onClick={() => copy(ntfyTopicUrl(serverUrl, topic))}>
                  {copied ? t('calendarFeed.copied') : t('calendarFeed.copy')}
                </Button>
              </div>
              <p className="profile-setting-desc">{t('ntfy.subscribeHint')}</p>
              {appLink && (
                <a className={buttonVariants({ className: 'calendar-feed-open' })} href={appLink}>
                  {t('ntfy.openInApp')}
                </a>
              )}
            </div>
            <div className="calendar-feed-actions">
              <Button type="button" variant="secondary" onClick={() => test.mutate()} disabled={test.isPending}>
                {test.isPending ? t('common.loading') : t('ntfy.sendTest')}
              </Button>
              <Button type="button" variant="secondary" onClick={() => setDraft(topic)}>
                {t('ntfy.changeTopic')}
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => saveTopic.mutate(null)}
                disabled={saveTopic.isPending}
              >
                {t('ntfy.turnOff')}
              </Button>
            </div>
            {testResult && (
              <p className="profile-setting-desc" role="status">
                {testResult === 'ok' ? t('ntfy.testSent') : testResult}
              </p>
            )}
          </>
        ) : (
          <Button type="button" onClick={() => setDraft(randomTopic())}>
            {t('ntfy.setUp')}
          </Button>
        )}
      </SectionCard>
    </section>
  )
}
