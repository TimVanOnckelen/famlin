import { FormField } from '@famlin/ui/common/form-field'
import { Input } from '@famlin/ui/input'
import { Button } from '@famlin/ui/button'
import { SectionCard } from '@famlin/ui/common/section-card'
import { FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import {
  connectPersonalImmich,
  disconnectPersonalImmich,
  finishPersonalImmichSso,
  startPersonalImmichSso,
  testPersonalImmichKey,
  type PersonalImmichConnection,
  type PersonalImmichTestResult,
} from '@famlin/api-client'
import {
  personalImmichError,
  PERSONAL_IMMICH_CONNECTION_KEY,
  removePersonalImmichLibrary,
  usePersonalImmich,
} from '@/hooks/usePersonalImmich'
import { redirectToProvider, takeImmichSsoReturn } from '@/utils/immichSsoReturn'
import './MyImmichSection.css'

// Exact Immich permission names, so not translated.
const PERMISSIONS = ['user.read', 'asset.read', 'asset.view', 'asset.download', 'album.read']

// Profile → My Immich (issue #660).
export function MyImmichSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { connection } = usePersonalImmich()
  const status = connection?.status
  const previousStatus = useRef(status)

  const sso = useSsoReturn()

  // A finished disconnect job changed posts, comments and chats.
  useEffect(() => {
    if (previousStatus.current === 'disconnecting' && status !== 'disconnecting') void queryClient.invalidateQueries()
    previousStatus.current = status
  }, [status, queryClient])

  const disconnect = useMutation({
    mutationFn: ({ mode, skipFailed }: { mode: 'keep' | 'remove'; skipFailed?: boolean }) =>
      disconnectPersonalImmich(mode, skipFailed),
    onSuccess: (updated) => {
      removePersonalImmichLibrary(queryClient)
      queryClient.setQueryData(PERSONAL_IMMICH_CONNECTION_KEY, updated)
      if (updated.status === 'disconnected') void queryClient.invalidateQueries()
    },
  })

  if (!connection || (!connection.enabled && connection.status === 'disconnected' && !sso)) return null

  const busy = disconnect.isPending
  const run = (mode: 'keep' | 'remove', skipFailed?: boolean) => disconnect.mutate({ mode, skipFailed })
  const failedRemove = connection.disconnect?.mode === 'remove'

  return (
    <section>
      <SectionCard className="my-immich" title={<h2>{t('myImmich.title')}</h2>}>
        {connection.account && (
          <dl className="my-immich-account">
            <dt>{t('myImmich.account')}</dt>
            <dd>
              {connection.account.name} ({connection.account.email})
            </dd>
            {connection.keyPreview && (
              <>
                <dt>{t('myImmich.apiKey')}</dt>
                <dd>…{connection.keyPreview}</dd>
              </>
            )}
            <dt>{t('myImmich.shared')}</dt>
            <dd>{t('myImmich.itemCount', { count: connection.sharedCount })}</dd>
          </dl>
        )}

        {!connection.enabled && <p className="profile-setting-desc">{t('myImmich.turnedOff')}</p>}

        {sso && (
          <p className={sso.tone === 'alert' ? 'profile-error' : 'profile-setting-desc'} role={sso.tone}>
            {sso.text}
          </p>
        )}

        {status === 'disconnected' && connection.enabled && (
          <>
            <p className="profile-setting-desc">{t('myImmich.description')}</p>
            <ConnectOptions sso={connection.ssoAvailable} />
          </>
        )}

        {status === 'reconnect' && connection.enabled && (
          <>
            <p className="profile-error" role="alert">
              {t(connection.ssoAvailable ? 'myImmich.reconnectMessageSso' : 'myImmich.reconnectMessage')}
            </p>
            <ConnectOptions sso={connection.ssoAvailable} />
          </>
        )}

        {(status === 'connected' || status === 'reconnect') && (
          <Disconnect connection={connection} busy={busy} onConfirm={run} />
        )}

        {status === 'disconnecting' && (
          <p className="profile-setting-desc" role="status">
            {t('myImmich.disconnecting', { count: connection.disconnect?.remaining ?? 0 })}
          </p>
        )}

        {status === 'disconnectFailed' && (
          <>
            <p className="profile-error" role="alert">
              {t(failedRemove ? 'myImmich.failedRemove' : 'myImmich.failedKeep', {
                count: connection.disconnect?.failed ?? 0,
              })}
            </p>
            {!failedRemove && <p className="profile-setting-desc">{t('myImmich.skipHint')}</p>}
            <div className="my-immich-actions">
              <Button type="button" disabled={busy} onClick={() => run(failedRemove ? 'remove' : 'keep')}>
                {t('myImmich.tryAgain')}
              </Button>
              {!failedRemove && (
                <>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => run('keep', true)}>
                    {t('myImmich.finishWithout')}
                  </Button>
                  <Button type="button" variant="secondary" disabled={busy} onClick={() => run('remove')}>
                    {t('myImmich.removeShared')}
                  </Button>
                </>
              )}
            </div>
          </>
        )}

        {disconnect.isError && (
          <p className="profile-error" role="alert">
            {personalImmichError(disconnect.error, t)}
          </p>
        )}
      </SectionCard>
    </section>
  )
}

// What came of an SSO round trip, or null when there was none. `tone` is the
// message's ARIA role.
type SsoResult = { tone: 'status' | 'alert'; text: string } | null

function useSsoReturn(): SsoResult {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [result, setResult] = useState<SsoResult>(null)

  // Not a mutation: taking the query is what makes this run once, also when
  // StrictMode runs the effect twice.
  useEffect(() => {
    const query = takeImmichSsoReturn()
    if (query === null) return
    const error = new URLSearchParams(query).get('error')
    if (error) {
      setResult(
        error === 'access_denied'
          ? { tone: 'status', text: t('myImmich.ssoCancelled') }
          : { tone: 'alert', text: t('myImmich.errors.immichSsoFailed') }
      )
      return
    }
    setResult({ tone: 'status', text: t('myImmich.ssoFinishing') })
    void (async () => {
      try {
        const connection = await finishPersonalImmichSso(query)
        // A status request still in flight would overwrite the new one.
        await queryClient.cancelQueries({ queryKey: PERSONAL_IMMICH_CONNECTION_KEY })
        removePersonalImmichLibrary(queryClient)
        queryClient.setQueryData(PERSONAL_IMMICH_CONNECTION_KEY, connection)
        setResult({ tone: 'status', text: t('myImmich.ssoConnected') })
      } catch (error) {
        setResult({ tone: 'alert', text: personalImmichError(error, t) })
      }
    })()
  }, [queryClient, t])

  return result
}

// With SSO set up it comes first and the API key is the way out.
function ConnectOptions({ sso }: { sso?: boolean }) {
  const { t } = useTranslation()
  const [useKey, setUseKey] = useState(false)
  const start = useMutation({
    mutationFn: async () => redirectToProvider((await startPersonalImmichSso('web')).url),
  })

  if (!sso) return <KeyForm warn />
  return (
    <>
      <p className="my-immich-warning">{t('myImmich.originalWarning')}</p>
      <div className="my-immich-actions">
        <Button type="button" disabled={start.isPending} onClick={() => start.mutate()}>
          {start.isPending ? t('common.loading') : t('myImmich.connectSso')}
        </Button>
      </div>
      {start.isError && (
        <p className="profile-error" role="alert">
          {personalImmichError(start.error, t)}
        </p>
      )}
      <Button type="button" className="my-immich-link" aria-expanded={useKey} onClick={() => setUseKey(!useKey)}>
        {t('myImmich.useApiKey')}
      </Button>
      {useKey && <KeyForm />}
    </>
  )
}

// The key only ever lives in this component's state: the mutations take no
// variables and turn errors into text, so the mutation cache never holds it.
function KeyForm({ warn = false }: { warn?: boolean }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [apiKey, setApiKey] = useState('')
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null)

  function describe(test: PersonalImmichTestResult): { ok: boolean; text: string } {
    if (test.ok) return { ok: true, text: t('myImmich.testOk', { name: test.account.name, email: test.account.email }) }
    if (test.error === 'missingPermissions') {
      return { ok: false, text: t('myImmich.errors.immichMissingPermissions', { missing: test.missing.join(', ') }) }
    }
    const code = test.error === 'unreachable' ? 'immichUnreachable' : 'immichUnauthorized'
    return { ok: false, text: t(`myImmich.errors.${code}`) }
  }

  const test = useMutation({
    mutationFn: async () => {
      try {
        setResult(describe(await testPersonalImmichKey(apiKey.trim())))
      } catch (error) {
        setResult({ ok: false, text: personalImmichError(error, t) })
      }
    },
  })
  const connect = useMutation({
    mutationFn: async () => {
      let connection: PersonalImmichConnection
      try {
        connection = await connectPersonalImmich(apiKey.trim())
      } catch (error) {
        setResult({ ok: false, text: personalImmichError(error, t) })
        return
      }
      setApiKey('')
      setResult(null)
      removePersonalImmichLibrary(queryClient)
      queryClient.setQueryData(PERSONAL_IMMICH_CONNECTION_KEY, connection)
    },
  })
  const disabled = !apiKey.trim() || test.isPending || connect.isPending

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!disabled) connect.mutate()
  }

  return (
    <form className="my-immich-form" onSubmit={submit}>
      <p className="profile-setting-desc">{t('myImmich.keyHelp')}</p>
      <ul className="my-immich-permissions">
        {PERMISSIONS.map((permission) => (
          <li key={permission}>
            <code>{permission}</code>
          </li>
        ))}
      </ul>
      {warn && <p className="my-immich-warning">{t('myImmich.originalWarning')}</p>}
      <FormField htmlFor="MyImmichSection-apiKey" label={t('myImmich.apiKey')}>
        <Input
          id="MyImmichSection-apiKey"
          type="password"
          autoComplete="off"
          spellCheck={false}
          value={apiKey}
          onChange={(e) => {
            setApiKey(e.target.value)
            setResult(null)
          }}
        />
      </FormField>
      {result && (
        <p className={result.ok ? 'profile-setting-desc' : 'profile-error'} role={result.ok ? 'status' : 'alert'}>
          {result.text}
        </p>
      )}
      <div className="my-immich-actions">
        <Button type="button" variant="secondary" disabled={disabled} onClick={() => test.mutate()}>
          {test.isPending ? t('common.loading') : t('myImmich.test')}
        </Button>
        <Button type="submit" disabled={disabled}>
          {connect.isPending ? t('common.loading') : t('myImmich.connect')}
        </Button>
      </div>
    </form>
  )
}

function Disconnect({
  connection,
  busy,
  onConfirm,
}: {
  connection: PersonalImmichConnection
  busy: boolean
  onConfirm: (mode: 'keep' | 'remove') => void
}) {
  const { t } = useTranslation()
  const [choosing, setChoosing] = useState(false)

  if (!choosing) {
    return (
      <div className="my-immich-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          // With nothing shared there is nothing to choose.
          onClick={() => (connection.sharedCount > 0 ? setChoosing(true) : onConfirm('keep'))}
        >
          {t('myImmich.disconnect')}
        </Button>
      </div>
    )
  }

  return (
    <div className="my-immich-choice" role="group" aria-label={t('myImmich.disconnect')}>
      <p className="profile-setting-desc">{t('myImmich.disconnectQuestion', { count: connection.sharedCount })}</p>
      {(['keep', 'remove'] as const).map((mode) => (
        <div key={mode}>
          <Button type="button" variant="secondary" disabled={busy} onClick={() => onConfirm(mode)}>
            {t(mode === 'keep' ? 'myImmich.keepShared' : 'myImmich.removeShared')}
          </Button>
          <p className="profile-setting-desc">{t(mode === 'keep' ? 'myImmich.keepHint' : 'myImmich.removeHint')}</p>
        </div>
      ))}
      <div className="my-immich-actions">
        <Button type="button" variant="secondary" onClick={() => setChoosing(false)}>
          {t('common.cancel')}
        </Button>
      </div>
    </div>
  )
}
