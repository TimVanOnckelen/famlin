import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import axios from 'axios'
import {
  fetchNtfyConfig,
  NTFY_TOPIC_PATTERN,
  ntfySubscribeLink,
  ntfyTopicFromBytes,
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

// The `code`s POST /api/notifications/ntfy/test answers with.
const TEST_ERROR_CODES: unknown[] = ['ntfyDisabled', 'ntfyTopicMissing', 'ntfyUnreachable', 'ntfyRejected']

function randomTopic(): string {
  return ntfyTopicFromBytes(crypto.getRandomValues(new Uint8Array(20)))
}

// ntfy, the alternative to Expo push for self-hosters (server feature
// `ntfyNotifications`): the member picks a topic on the admin's ntfy server
// and subscribes to it in the ntfy app. It follows the push toggles above.
// Hidden on servers without the feature or while the admin has it off.
export function NtfySection({
  serverInfo,
  onUserUpdated,
}: {
  serverInfo: ServerInfo | null | undefined
  onUserUpdated: (user: User) => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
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
      queryClient.invalidateQueries({ queryKey: NTFY_CONFIG_QUERY_KEY })
    },
  })

  const test = useMutation({
    mutationFn: sendNtfyTest,
    onSuccess: () => setTestResult('ok'),
    onError: (error) => {
      const code = axios.isAxiosError(error) ? error.response?.data?.code : undefined
      setTestResult(TEST_ERROR_CODES.includes(code) ? `ntfy.errors.${code}` : 'ntfy.testFailed')
    },
  })

  const config = configQuery.data
  if (!supported || !config?.enabled || !config.serverUrl) return null

  const serverUrl = config.serverUrl
  const topic = config.topic
  const editing = draft !== null
  const draftValid = draft !== null && NTFY_TOPIC_PATTERN.test(draft.trim())
  const appLink = topic ? ntfySubscribeLink(serverUrl, topic) : null
  const host = (() => {
    try {
      return new URL(serverUrl).host
    } catch {
      return serverUrl
    }
  })()

  return (
    <section className="profile-section">
      <h2 className="profile-section-title">{t('ntfy.title')}</h2>
      <p className="profile-setting-desc">{t('ntfy.description', { host })}</p>

      {saveTopic.isError && (
        <div className="profile-error" role="alert">
          {t('ntfy.saveFailed')}
        </div>
      )}

      {editing ? (
        <div className="calendar-feed-created">
          <label className="calendar-feed-url-label" htmlFor="ntfy-topic">
            {t('ntfy.topicLabel')}
          </label>
          <div className="calendar-feed-url-row">
            <input
              id="ntfy-topic"
              className="field-input calendar-feed-url"
              value={draft}
              maxLength={64}
              onChange={(e) => setDraft(e.target.value)}
              aria-invalid={!draftValid}
            />
            <button type="button" className="btn btn-secondary" onClick={() => setDraft(randomTopic())}>
              {t('ntfy.randomTopic')}
            </button>
          </div>
          <p className="profile-setting-desc">{t('ntfy.topicHint')}</p>
          <div className="calendar-feed-actions">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!draftValid || saveTopic.isPending}
              onClick={() => saveTopic.mutate(draft.trim())}
            >
              {saveTopic.isPending ? t('common.loading') : t('ntfy.save')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setDraft(null)}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : topic ? (
        <>
          <div className="calendar-feed-created">
            <span className="calendar-feed-url-label">{t('ntfy.subscribeTo')}</span>
            <div className="calendar-feed-url-row">
              <input
                className="field-input calendar-feed-url"
                value={ntfyTopicUrl(serverUrl, topic)}
                readOnly
                aria-label={t('ntfy.topicLabel')}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button type="button" className="btn btn-secondary" onClick={() => copy(ntfyTopicUrl(serverUrl, topic))}>
                {copied ? t('calendarFeed.copied') : t('calendarFeed.copy')}
              </button>
            </div>
            <p className="profile-setting-desc">{t('ntfy.subscribeHint')}</p>
            {appLink && (
              <a className="btn btn-primary calendar-feed-open" href={appLink}>
                {t('ntfy.openInApp')}
              </a>
            )}
          </div>
          <div className="calendar-feed-actions">
            <button type="button" className="btn btn-secondary" onClick={() => test.mutate()} disabled={test.isPending}>
              {test.isPending ? t('common.loading') : t('ntfy.sendTest')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => setDraft(topic)}>
              {t('ntfy.changeTopic')}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => saveTopic.mutate(null)}
              disabled={saveTopic.isPending}
            >
              {t('ntfy.turnOff')}
            </button>
          </div>
          {testResult && (
            <p className="profile-setting-desc" role="status">
              {testResult === 'ok' ? t('ntfy.testSent') : t(testResult)}
            </p>
          )}
        </>
      ) : (
        <button type="button" className="btn btn-primary calendar-feed-action" onClick={() => setDraft(randomTopic())}>
          {t('ntfy.setUp')}
        </button>
      )}
    </section>
  )
}
