import { FormEvent, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { deletePasskey, fetchPasskeys } from '@famlin/api-client'
import { useModalFocus } from '@/hooks/useModalFocus'
import { addPasskey, passkeyFailureKey, passkeysSupportedHere } from '@/utils/passkeys'
import './TwoFactorModal.css'

// A member's own passkeys: the list, adding one (after the password, for an
// account that has one) and removing one.
export function PasskeysModal({ hasPassword, onClose }: { hasPassword: boolean; onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const cardRef = useRef<HTMLDivElement>(null)
  useModalFocus(cardRef, onClose)
  const passkeys = useQuery({ queryKey: ['passkeys'], queryFn: fetchPasskeys })
  const [adding, setAdding] = useState(false)
  const [name, setName] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const enabled = !!passkeys.data?.enabled && passkeysSupportedHere()
  const items = passkeys.data?.items ?? []
  const date = (value: string) => new Date(value).toLocaleDateString(i18n.language)

  const remove = useMutation({
    mutationFn: deletePasskey,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['passkeys'] }),
    onError: () => setError(t('passkeys.failed')),
  })

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      queryClient.setQueryData(['passkeys'], await addPasskey(name.trim(), hasPassword ? password : undefined))
      setAdding(false)
      setName('')
      setPassword('')
    } catch (err) {
      const key = passkeyFailureKey(err)
      if (key) setError(t(key))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal aria-label={t('passkeys.title')}>
      <div className="modal-card two-factor-card" ref={cardRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">{t('passkeys.title')}</h2>
        <p className="two-factor-text">{t('passkeys.intro')}</p>
        {passkeys.isLoading && <p className="two-factor-text">{t('common.loading')}</p>}
        {passkeys.isSuccess && !passkeys.data.enabled && (
          <p className="two-factor-status" role="status">
            {t('passkeys.disabledNote')}
          </p>
        )}
        {passkeys.isSuccess && passkeys.data.enabled && !passkeysSupportedHere() && (
          <p className="two-factor-status" role="status">
            {t('passkeys.unsupportedBrowser')}
          </p>
        )}

        {items.length > 0 && (
          <ul className="passkey-list">
            {items.map((passkey) => (
              <li key={passkey.id}>
                <div>
                  <strong>{passkey.name}</strong>
                  <span>
                    {t('passkeys.added', { date: date(passkey.createdAt) })}
                    {' · '}
                    {passkey.lastUsedAt
                      ? t('passkeys.lastUsed', { date: date(passkey.lastUsedAt) })
                      : t('passkeys.neverUsed')}
                  </span>
                  {!passkey.usable && passkeys.data?.enabled && <span>{t('passkeys.unusable')}</span>}
                </div>
                <button
                  type="button"
                  className="btn btn-secondary"
                  aria-label={t('passkeys.removeNamed', { name: passkey.name })}
                  disabled={remove.isPending}
                  onClick={() => {
                    if (window.confirm(t('passkeys.removeConfirm', { name: passkey.name }))) remove.mutate(passkey.id)
                  }}
                >
                  {t('passkeys.remove')}
                </button>
              </li>
            ))}
          </ul>
        )}
        {passkeys.isSuccess && items.length === 0 && enabled && !adding && (
          <p className="two-factor-text">{t('passkeys.empty')}</p>
        )}

        {adding ? (
          <form className="two-factor-form" onSubmit={submit}>
            <label className="field">
              <span className="field-label">{t('passkeys.nameLabel')}</span>
              <input
                className="field-input"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={t('passkeys.namePlaceholder')}
                maxLength={60}
                required
                autoFocus
              />
            </label>
            {hasPassword && (
              <label className="field">
                <span className="field-label">{t('twoFactor.passwordLabel')}</span>
                <input
                  className="field-input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required
                />
              </label>
            )}
            <div className="two-factor-actions">
              <button type="button" className="btn btn-secondary" onClick={() => setAdding(false)} disabled={busy}>
                {t('common.cancel')}
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t('passkeys.create')}
              </button>
            </div>
          </form>
        ) : (
          enabled && (
            <div className="two-factor-actions">
              <button
                type="button"
                className="btn btn-primary"
                onClick={() => {
                  setError(null)
                  setAdding(true)
                }}
              >
                {t('passkeys.add')}
              </button>
            </div>
          )
        )}

        {error && (
          <div className="modal-error" role="alert">
            {error}
          </div>
        )}
        <button type="button" className="btn btn-secondary two-factor-close" onClick={onClose}>
          {t('common.close')}
        </button>
      </div>
    </div>
  )
}
