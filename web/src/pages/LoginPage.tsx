import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  fetchOidcConfig,
  loginWithPassword,
  twoFactorErrorCode,
  OidcConfig,
  startBrowserOidcLogin,
  completeBrowserOidcLogin,
  clearBrowserOidcLogin,
  fetchServerInfo,
} from '@famlin/api-client'
import { BrandIcon } from '@/components/Logo'
import { usePasskeysEnabled } from '@/hooks/usePasskeysEnabled'
import { passkeyFailureKey, signInWithPasskey } from '@/utils/passkeys'
import { useBranding } from '@/hooks/useBranding'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { useAuthStore } from '@/stores/authStore'
import { rememberReturnPath, takeReturnPath, inviteTokenFromReturnPath, paths } from '@/utils/routes'
import { DEMO_LOGIN } from '@/utils/demo'
import { SUPPORTED_LANGUAGES, storeLanguage, type SupportedLanguage } from '@/i18n'
import './LoginPage.css'

function getOidcRedirectUri(): string {
  return new URL('/', window.location.origin).toString()
}

// The login/splash "photo-collage arrival" pattern from the styleguide:
// three tilted polaroid frames (−8° / −2° / +7°) over a soft primary-tint
// glow, setting the photo-forward tone before any real photos are loaded.
function PhotoCollage() {
  return (
    <div className="login-collage" aria-hidden="true">
      <div className="login-collage-glow" />
      <div className="login-polaroid login-polaroid-left">
        <div className="login-polaroid-photo" />
      </div>
      <div className="login-polaroid login-polaroid-center">
        <div className="login-polaroid-photo" />
      </div>
      <div className="login-polaroid login-polaroid-right">
        <div className="login-polaroid-photo" />
      </div>
    </div>
  )
}

export function LoginPage() {
  const { t, i18n } = useTranslation()
  const branding = useBranding()
  const { setAuth } = useAuthStore()
  const navigate = useNavigate()
  const client = useQueryClient()
  const ssoStarted = useRef(false)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // The second step of an account with two-step verification.
  const [codeStep, setCodeStep] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isSsoLoading, setIsSsoLoading] = useState(false)
  const [isPasskeyLoading, setIsPasskeyLoading] = useState(false)
  const passkeysEnabled = usePasskeysEnabled()
  const [oidcConfig, setOidcConfig] = useState<OidcConfig | null>(null)
  // Same query key as ReadOnlyBanner, so signing in reuses the response.
  const { data: serverInfo } = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })

  useEffect(() => {
    fetchOidcConfig()
      .then(setOidcConfig)
      .catch(() => setOidcConfig(null))
  }, [])

  // Finish an SSO round-trip: the provider redirected back to us with
  // ?code=&state= — exchange it for a session (same flow as the admin UI).
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const state = params.get('state')
    const providerError = params.get('error')
    if ((!providerError && !code) || ssoStarted.current) return
    ssoStarted.current = true
    const returnPath = takeReturnPath()
    const inviteToken = inviteTokenFromReturnPath(returnPath)
    const failedPath = inviteToken ? `${paths.join(inviteToken)}?loginError=1` : window.location.pathname

    // The provider redirected back without a code (user denied consent, or
    // the authorization failed upstream) — abort the stored round trip and
    // tell the user, instead of silently landing back on the form.
    if (providerError) {
      clearBrowserOidcLogin()
      navigate(failedPath, { replace: true })
      setError(t('login.ssoLoginFailed'))
      return
    }
    if (!code) return

    async function finishSsoLogin() {
      setIsSsoLoading(true)
      try {
        const result = await completeBrowserOidcLogin(code!, state, getOidcRedirectUri(), inviteToken)
        // Drop ?code=&state= from the URL and restore the deep link the user
        // started from (see rememberReturnPath) before the app takes over —
        // setAuth unmounts this page.
        if (inviteToken) client.removeQueries({ queryKey: ['groups'] })
        navigate(inviteToken ? paths.feed : (returnPath ?? window.location.pathname), { replace: true })
        await setAuth(result.user, result.token)
      } catch (err: any) {
        // err.message is an untranslated slug from the shared helper — show
        // the backend's translated error when there is one, else the generic.
        setError(err.response?.data?.error || t('login.ssoLoginFailed'))
        navigate(failedPath, { replace: true })
      } finally {
        setIsSsoLoading(false)
      }
    }

    finishSsoLogin()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function handleSsoLogin() {
    if (!oidcConfig?.enabled) return

    setIsSsoLoading(true)
    setError(null)
    try {
      const url = await startBrowserOidcLogin(oidcConfig, getOidcRedirectUri())
      rememberReturnPath(window.location.pathname + window.location.search + window.location.hash)
      window.location.assign(url)
    } catch {
      setError(t('login.ssoLoginFailed'))
      setIsSsoLoading(false)
    }
  }

  // No email first: the browser shows the passkeys it holds for this
  // server and the chosen one says who is signing in.
  async function handlePasskeyLogin() {
    setError(null)
    setIsPasskeyLoading(true)
    try {
      const result = await signInWithPasskey()
      await setAuth(result.user, result.token)
    } catch (err) {
      // Closing the browser's prompt is not an error worth showing.
      const key = passkeyFailureKey(err)
      if (key) setError(t(key))
    } finally {
      setIsPasskeyLoading(false)
    }
  }

  async function handlePasswordLogin(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    setIsLoading(true)
    try {
      const result = await loginWithPassword(email.trim(), password, undefined, codeStep ? totpCode.trim() : undefined)
      await setAuth(result.user, result.token)
    } catch (err: any) {
      // The password was right and the account has two-step verification:
      // ask for the code and send the same sign-in again with it.
      if (twoFactorErrorCode(err) === 'twoFactorRequired' && !codeStep) {
        setCodeStep(true)
        return
      }
      setError(err.response?.data?.error || t('login.loginFailed'))
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <div className="login-page">
      <div className="login-panel">
        <PhotoCollage />

        <div className="login-brand">
          <BrandIcon size={76} />
          <h1 className="login-wordmark">{branding?.name ?? t('common.appName')}</h1>
          <p className="login-subtitle">{t('login.subtitle')}</p>
        </div>

        {serverInfo?.readOnly && (
          <section className="login-demo" aria-labelledby="login-demo-title">
            <h2 id="login-demo-title" className="login-demo-title">
              {t('demo.demoTitle')}
            </h2>
            <p>{t('demo.demoText')}</p>
            <p className="login-demo-credentials">
              {t('demo.demoCredentials')} <code>{DEMO_LOGIN.email}</code> / <code>{DEMO_LOGIN.password}</code>
            </p>
            <button
              className="btn btn-secondary login-demo-fill"
              type="button"
              onClick={() => {
                setEmail(DEMO_LOGIN.email)
                setPassword(DEMO_LOGIN.password)
              }}
            >
              {t('demo.useDemoLogin')}
            </button>
          </section>
        )}

        <div className="login-card">
          <form onSubmit={handlePasswordLogin} className="login-form">
            {codeStep ? (
              <>
                <p className="login-code-intro">{t('login.codeIntro')}</p>
                <label className="field">
                  <span className="field-label">{t('login.codeLabel')}</span>
                  <input
                    className="field-input"
                    type="text"
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder="123456"
                    autoComplete="one-time-code"
                    maxLength={40}
                    required
                    autoFocus
                  />
                  <span className="login-code-hint">{t('login.codeHint')}</span>
                </label>
              </>
            ) : (
              <>
                <label className="field">
                  <span className="field-label">{t('login.emailLabel')}</span>
                  <input
                    className="field-input"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder={t('login.emailPlaceholder')}
                    autoComplete="email"
                    required
                    autoFocus
                  />
                </label>

                <label className="field">
                  <span className="field-label">{t('login.passwordLabel')}</span>
                  <input
                    className="field-input"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('login.passwordPlaceholder')}
                    autoComplete="current-password"
                    required
                  />
                </label>
              </>
            )}

            <button className="btn btn-primary login-submit" type="submit" disabled={isLoading}>
              {isLoading ? t('common.loading') : t(codeStep ? 'login.codeSubmit' : 'login.loginButton')}
            </button>
            {codeStep && (
              <button
                className="btn btn-secondary"
                type="button"
                onClick={() => {
                  setCodeStep(false)
                  setTotpCode('')
                  setError(null)
                }}
              >
                {t('common.back')}
              </button>
            )}
          </form>

          {passkeysEnabled && !codeStep && (
            <>
              <div className="login-divider">
                <span>{t('common.or')}</span>
              </div>
              <button
                className="btn btn-secondary login-sso"
                type="button"
                onClick={handlePasskeyLogin}
                disabled={isPasskeyLoading}
              >
                {isPasskeyLoading ? t('common.loading') : t('login.passkeyButton')}
              </button>
            </>
          )}

          {oidcConfig?.enabled && !codeStep && (
            <>
              <div className="login-divider">
                <span>{t('common.or')}</span>
              </div>
              <button
                className="btn btn-secondary login-sso"
                type="button"
                onClick={handleSsoLogin}
                disabled={isSsoLoading}
              >
                {isSsoLoading ? t('common.loading') : t('login.loginWithSso', { name: oidcConfig.name })}
              </button>
            </>
          )}

          {error && (
            <div className="login-error" role="alert">
              {error}
            </div>
          )}
        </div>

        <p className="login-hint">{t('login.invitationOnly')}</p>

        <select
          className="login-language"
          value={i18n.resolvedLanguage ?? i18n.language}
          onChange={(e) => {
            const lang = e.target.value as SupportedLanguage
            storeLanguage(lang)
            void i18n.changeLanguage(lang)
          }}
          aria-label={t('profile.language')}
        >
          {SUPPORTED_LANGUAGES.map((lang) => (
            <option key={lang} value={lang}>
              {t(`profile.languages.${lang}`)}
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}
