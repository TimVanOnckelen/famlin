import { FormEvent, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import QRCode from 'qrcode'
import {
  disableTwoFactor,
  enableTwoFactor,
  fetchTwoFactorStatus,
  regenerateRecoveryCodes,
  startTwoFactorSetup,
  twoFactorErrorCode,
  type TwoFactorSetup,
} from '@famlin/api-client'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { useModalFocus } from '@/hooks/useModalFocus'
import './TwoFactorModal.css'

type Step = 'overview' | 'password' | 'scan' | 'codes' | 'confirm-off' | 'confirm-codes'

// Two-step verification for password sign-in: switching it on (password,
// scan the QR code, confirm a code, save the recovery codes), getting new
// recovery codes and switching it off.
export function TwoFactorModal({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const cardRef = useRef<HTMLDivElement>(null)
  useModalFocus(cardRef, onClose)
  const status = useQuery({ queryKey: ['two-factor'], queryFn: fetchTwoFactorStatus })
  const [step, setStep] = useState<Step>('overview')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [setup, setSetup] = useState<TwoFactorSetup | null>(null)
  const [qr, setQr] = useState<string | null>(null)
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const { copied, copy } = useCopyToClipboard()

  // Drawn in the browser: the secret never goes to a QR service.
  useEffect(() => {
    let cancelled = false
    if (!setup) return
    QRCode.toDataURL(setup.otpauthUrl, { margin: 1, width: 360, errorCorrectionLevel: 'M' })
      .then((url) => !cancelled && setQr(url))
      .catch(() => !cancelled && setQr(null))
    return () => {
      cancelled = true
    }
  }, [setup])

  function go(next: Step) {
    setStep(next)
    setError(null)
    setCode('')
    if (next === 'overview') setPassword('')
  }

  function errorText(err: unknown): string {
    const reason = twoFactorErrorCode(err)
    if (reason === 'currentPasswordIncorrect') return t('twoFactor.wrongPassword')
    if (reason === 'twoFactorInvalid') return t('twoFactor.wrongCode')
    if (reason === 'twoFactorLocked') return t('twoFactor.locked')
    return t('twoFactor.failed')
  }

  async function run(event: FormEvent, action: () => Promise<void>) {
    event.preventDefault()
    setError(null)
    setBusy(true)
    try {
      await action()
      await queryClient.invalidateQueries({ queryKey: ['two-factor'] })
    } catch (err) {
      setError(errorText(err))
    } finally {
      setBusy(false)
    }
  }

  const passwordField = (
    <label className="field">
      <span className="field-label">{t('twoFactor.passwordLabel')}</span>
      <input
        className="field-input"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
        required
        autoFocus
      />
    </label>
  )
  const codeField = (label: string, autoFocus = false) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <input
        className="field-input"
        type="text"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        placeholder="123456"
        autoComplete="one-time-code"
        maxLength={40}
        required
        autoFocus={autoFocus}
      />
    </label>
  )
  const backButton = (
    <button type="button" className="btn btn-secondary" onClick={() => go('overview')} disabled={busy}>
      {t('common.back')}
    </button>
  )

  return (
    <div className="modal-overlay" onClick={onClose} role="dialog" aria-modal aria-label={t('twoFactor.title')}>
      <div className="modal-card two-factor-card" ref={cardRef} tabIndex={-1} onClick={(e) => e.stopPropagation()}>
        <h2 className="modal-title">{t('twoFactor.title')}</h2>

        {step === 'overview' && (
          <>
            <p className="two-factor-text">{t('twoFactor.intro')}</p>
            {status.isLoading && <p className="two-factor-text">{t('common.loading')}</p>}
            {status.isError && <div className="modal-error">{t('twoFactor.failed')}</div>}
            {status.data && !status.data.enabled && (
              <div className="two-factor-actions">
                <button type="button" className="btn btn-primary" onClick={() => go('password')}>
                  {t('twoFactor.setUp')}
                </button>
              </div>
            )}
            {status.data?.enabled && (
              <>
                <p className="two-factor-status" role="status">
                  {t('twoFactor.statusOn', {
                    date: status.data.enabledAt
                      ? new Date(status.data.enabledAt).toLocaleDateString(i18n.language)
                      : '',
                  })}
                  <br />
                  {t('twoFactor.codesLeft', { count: status.data.recoveryCodesLeft })}
                </p>
                <div className="two-factor-actions">
                  <button type="button" className="btn btn-secondary" onClick={() => go('confirm-codes')}>
                    {t('twoFactor.newCodes')}
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => go('confirm-off')}>
                    {t('twoFactor.turnOff')}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {step === 'password' && (
          <form
            className="two-factor-form"
            onSubmit={(event) =>
              run(event, async () => {
                setSetup(await startTwoFactorSetup(password))
                go('scan')
              })
            }
          >
            <p className="two-factor-text">{t('twoFactor.passwordIntro')}</p>
            {passwordField}
            <div className="two-factor-actions">
              {backButton}
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t('twoFactor.continue')}
              </button>
            </div>
          </form>
        )}

        {step === 'scan' && setup && (
          <form
            className="two-factor-form"
            onSubmit={(event) =>
              run(event, async () => {
                setRecoveryCodes(await enableTwoFactor(code.trim()))
                go('codes')
              })
            }
          >
            <p className="two-factor-text">{t('twoFactor.scanIntro')}</p>
            {qr && <img className="two-factor-qr" src={qr} alt={t('twoFactor.qrAlt')} width={180} height={180} />}
            <div className="two-factor-secret">
              <span>{t('twoFactor.secretLabel')}</span>
              <code>{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            </div>
            {codeField(t('twoFactor.codeLabel'), true)}
            <div className="two-factor-actions">
              {backButton}
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t('twoFactor.turnOn')}
              </button>
            </div>
          </form>
        )}

        {step === 'codes' && (
          <>
            <p className="two-factor-status" role="status">
              {t('twoFactor.recoveryIntro')}
            </p>
            <ul className="two-factor-codes">
              {recoveryCodes.map((recoveryCode) => (
                <li key={recoveryCode}>
                  <code>{recoveryCode}</code>
                </li>
              ))}
            </ul>
            <div className="two-factor-actions">
              <button type="button" className="btn btn-secondary" onClick={() => copy(recoveryCodes.join('\n'))}>
                {copied ? t('twoFactor.copied') : t('twoFactor.copyCodes')}
              </button>
              <button type="button" className="btn btn-primary" onClick={onClose}>
                {t('twoFactor.done')}
              </button>
            </div>
          </>
        )}

        {(step === 'confirm-off' || step === 'confirm-codes') && (
          <form
            className="two-factor-form"
            onSubmit={(event) =>
              run(event, async () => {
                if (step === 'confirm-off') {
                  await disableTwoFactor(password, code.trim())
                  go('overview')
                } else {
                  setRecoveryCodes(await regenerateRecoveryCodes(password, code.trim()))
                  go('codes')
                }
              })
            }
          >
            <p className="two-factor-text">
              {t(step === 'confirm-off' ? 'twoFactor.turnOffIntro' : 'twoFactor.newCodesIntro')}
            </p>
            {passwordField}
            {codeField(t('twoFactor.confirmCodeLabel'))}
            <div className="two-factor-actions">
              {backButton}
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {t(step === 'confirm-off' ? 'twoFactor.turnOff' : 'twoFactor.newCodes')}
              </button>
            </div>
          </form>
        )}

        {error && (
          <div className="modal-error" role="alert">
            {error}
          </div>
        )}

        {step !== 'codes' && (
          <button type="button" className="btn btn-secondary two-factor-close" onClick={onClose}>
            {t('common.close')}
          </button>
        )}
      </div>
    </div>
  )
}
