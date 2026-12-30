import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { BrandIcon } from '@/components/Logo'
import { usePasskeysEnabled } from '@/hooks/usePasskeysEnabled'
import { passkeyFailureKey, signInWithPasskeyForHandoff } from '@/utils/passkeys'
import './LoginPage.css'

// The page the mobile app opens in the system browser to sign in with a
// passkey (`/mobile-passkey`). A passkey belongs to this server's web
// address, and the one app shared by every Famlin server can't claim that
// address, so the ceremony happens here and the app gets a one-time code
// back through its famlin:// link, which it redeems for the session.
export function MobilePasskeyPage() {
  const { t } = useTranslation()
  const enabled = usePasskeysEnabled()
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)
  // Kept for a link to tap: a browser may refuse to open the app by itself
  // once the passkey prompt has used up the tap that started this.
  const [returnUrl, setReturnUrl] = useState<string | null>(null)

  async function signIn() {
    setError(null)
    setBusy(true)
    try {
      const code = await signInWithPasskeyForHandoff()
      const url = `famlin://passkey-callback?handoff=${encodeURIComponent(code)}`
      setReturnUrl(url)
      setDone(true)
      window.location.assign(url)
    } catch (err) {
      const key = passkeyFailureKey(err)
      if (key) setError(t(key))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <div className="login-brand">
          <BrandIcon size={76} />
          <h1 className="login-wordmark">{t('passkeys.mobileTitle')}</h1>
        </div>
        <div className="login-card">
          <p className="login-code-intro">
            {done ? t('passkeys.mobileDone') : enabled ? t('passkeys.mobileIntro') : t('passkeys.disabledNote')}
          </p>
          {enabled && !done && (
            <button className="btn btn-primary login-submit" type="button" onClick={signIn} disabled={busy}>
              {busy ? t('common.loading') : t('login.passkeyButton')}
            </button>
          )}
          {done && returnUrl && (
            <a className="btn btn-primary login-submit" href={returnUrl}>
              {t('passkeys.mobileReturn')}
            </a>
          )}
          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
