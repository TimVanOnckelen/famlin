import React, { useEffect, useRef, useState } from 'react'
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Alert,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import { useTranslation } from 'react-i18next'

import { Icon } from '@/components/Icon'
import { AppIcon } from '@/components/Logo'
import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { elevation } from '@/constants/elevation'
import { useAuthStore } from '@/stores/authStore'
import { fetchOidcConfig, loginWithPassword } from '@/api/auth'
import { twoFactorErrorCode } from '@famlin/api-client'
import { performOidcLogin, OidcCancelledError } from '@/utils/oidcLogin'
import { AppleSignInButton } from '@/components/AppleSignInButton'
import { fetchInvitePreview, registerViaInvite, acceptInvite, InvitePreview } from '@/api/invites'
import { getServerUrl } from '@/utils/storage'
import { setApiBaseUrl, getCurrentServerUrl } from '@/api/client'
import { Button } from '@/components/style/Button'

WebBrowser.maybeCompleteAuthSession()

interface InviteScreenProps {
  token: string
  server?: string
  onDone: () => void
}

type Mode = 'loading' | 'error' | 'choose' | 'register' | 'login'

function normalizeServerUrl(url: string): string {
  let trimmed = url.trim()
  if (!trimmed) return ''
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`
  }
  return trimmed.replace(/\/+$/, '')
}

// RN's URL polyfill doesn't implement `host`, so strip the scheme by hand.
function serverHost(url: string): string {
  return url.replace(/^https?:\/\//i, '').split('/')[0]
}

export function InviteScreen({ token, server, onDone }: InviteScreenProps) {
  const { t } = useTranslation()
  const user = useAuthStore((state) => state.user)
  const setAuth = useAuthStore((state) => state.setAuth)
  const [mode, setMode] = useState<Mode>('loading')
  const [preview, setPreview] = useState<InvitePreview | null>(null)
  const [errorMessage, setErrorMessage] = useState('')

  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // The second step of an account with two-step verification.
  const [codeStep, setCodeStep] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [ssoLoading, setSsoLoading] = useState(false)
  const [ssoEnabled, setSsoEnabled] = useState(false)
  const [ssoName, setSsoName] = useState('')
  const [appleEnabled, setAppleEnabled] = useState(false)
  // The server this invite belongs to, and whether it differs from the one
  // this device is signed in to / remembers. Anyone can craft an invite link
  // naming any server, so a foreign one is never persisted until the user
  // has actually signed in there (setAuth saves it together with the new
  // token), is shown to the user by host, and never receives the existing
  // session's token (see tokenBelongsToCurrentServer in the api-client).
  const [inviteServer, setInviteServer] = useState('')
  const [isForeignServer, setIsForeignServer] = useState(false)
  const previousServerRef = useRef<string | null>(null)

  useEffect(() => {
    ;(async () => {
      // A bad/expired invite link must never leave the app pointed at a
      // foreign server — remember what was active before we switch, and put
      // it back on every path that bails out without a completed invite.
      const previousServerUrl = getCurrentServerUrl()
      previousServerRef.current = previousServerUrl
      function restorePreviousServer() {
        if (previousServerUrl) setApiBaseUrl(previousServerUrl)
      }

      try {
        const storedServer = normalizeServerUrl((await getServerUrl()) || '')
        const targetServer = server ? normalizeServerUrl(server) : storedServer
        if (!targetServer) {
          setErrorMessage(t('invite.errors.noServer'))
          setMode('error')
          return
        }
        setApiBaseUrl(targetServer)

        let result: InvitePreview
        try {
          result = await fetchInvitePreview(token)
        } catch (err: any) {
          // No `response` means the request never reached the server (bad
          // host, TLS failure, connection refused, timeout) — distinguish
          // that from the server actually saying the invite is invalid, so
          // the user isn't told to ask for a new invite when the real
          // problem is the server address baked into this link.
          if (!err?.response) {
            restorePreviousServer()
            setErrorMessage(t('invite.errors.serverUnreachable', { server: targetServer }))
            setMode('error')
            return
          }
          throw err
        }

        setInviteServer(targetServer)
        setIsForeignServer(targetServer !== storedServer)
        setPreview(result)

        if (result.status !== 'valid') {
          restorePreviousServer()
          setErrorMessage(
            result.status === 'expired'
              ? t('invite.errors.expired')
              : result.status === 'used'
                ? t('invite.errors.used')
                : t('invite.errors.notFound')
          )
          setMode('error')
          return
        }

        if (result.email) setEmail(result.email)

        fetchOidcConfig()
          .then((config) => {
            setSsoEnabled(config.enabled)
            setSsoName(config.name)
            setAppleEnabled(!!config.appleSignInEnabled)
          })
          .catch(() => {
            setSsoEnabled(false)
            setAppleEnabled(false)
          })

        setMode('choose')
      } catch (err) {
        restorePreviousServer()
        setErrorMessage(t('invite.errors.notFound'))
        setMode('error')
      }
    })()
  }, [token, server])

  // Backing out of an invite for another server without signing in there:
  // point the client back at the server the existing session belongs to.
  function handleCancel() {
    if (previousServerRef.current) setApiBaseUrl(previousServerRef.current)
    onDone()
  }

  async function handleJoinExisting() {
    setSubmitting(true)
    try {
      await acceptInvite(token)
      onDone()
    } catch (err: any) {
      Alert.alert(t('invite.alerts.failedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleSsoLogin() {
    setSsoLoading(true)
    try {
      const config = await fetchOidcConfig()
      if (!config.enabled) {
        Alert.alert(t('invite.alerts.failedTitle'), t('login.ssoNotConfigured'))
        return
      }

      const loginResult = await performOidcLogin(config, token)
      await setAuth(loginResult.user, loginResult.token, inviteServer)
      onDone()
    } catch (err: any) {
      if (err instanceof OidcCancelledError) return
      Alert.alert(t('invite.alerts.failedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setSsoLoading(false)
    }
  }

  async function handleRegister() {
    if (!name.trim() || !password) {
      Alert.alert(t('invite.alerts.failedTitle'), t('invite.errors.fillRequired'))
      return
    }
    if (!preview?.email && !email.trim()) {
      Alert.alert(t('invite.alerts.failedTitle'), t('invite.errors.fillRequired'))
      return
    }
    setSubmitting(true)
    try {
      const result = await registerViaInvite(token, {
        name: name.trim(),
        email: preview?.email ? undefined : email.trim(),
        password,
      })
      await setAuth(result.user, result.token, inviteServer)
      onDone()
    } catch (err: any) {
      Alert.alert(t('invite.alerts.failedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setSubmitting(false)
    }
  }

  async function handleLogin() {
    if (!email.trim() || !password) {
      Alert.alert(t('invite.alerts.failedTitle'), t('login.alerts.enterEmailAndPassword'))
      return
    }
    setSubmitting(true)
    try {
      const result = await loginWithPassword(email.trim(), password, token, totpCode.trim() || undefined)
      await setAuth(result.user, result.token, inviteServer)
      onDone()
    } catch (err: any) {
      // The account has two-step verification: show the code field.
      if (twoFactorErrorCode(err) === 'twoFactorRequired' && !codeStep) {
        setCodeStep(true)
        return
      }
      Alert.alert(t('invite.alerts.failedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.logoSection}>
            <AppIcon size={80} />
            <Text style={styles.title}>{t('common.appName')}</Text>
          </View>

          {mode === 'loading' && <ActivityIndicator size="large" color={colors.primary} />}

          {mode === 'error' && (
            <View style={styles.stepContainer}>
              <Text style={styles.errorText}>{errorMessage}</Text>
              <Button variant="primary" style={styles.loginButton} onPress={onDone}>
                <Text style={styles.loginButtonText}>{t('invite.continueToApp')}</Text>
              </Button>
            </View>
          )}

          {mode !== 'loading' && mode !== 'error' && preview && (
            <View style={styles.stepContainer}>
              <Text style={styles.subtitle}>
                {preview.inviterName
                  ? t('invite.invitedByTitle', { inviter: preview.inviterName, group: preview.groupName })
                  : t('invite.invitedTitle', { group: preview.groupName })}
              </Text>

              {isForeignServer && (
                <Text style={styles.serverNotice}>{t('invite.serverNotice', { host: serverHost(inviteServer) })}</Text>
              )}

              {mode === 'choose' && (
                <>
                  {/* The current session belongs to the remembered server, so
                      joining with it only works for an invite on that same
                      server; a foreign server needs its own sign-in. */}
                  {user && !isForeignServer ? (
                    <Button
                      variant="primary"
                      style={[styles.loginButton, submitting && styles.loginButtonDisabled]}
                      onPress={handleJoinExisting}
                      disabled={submitting}
                    >
                      <Text style={styles.loginButtonText}>
                        {submitting ? t('common.loading') : t('invite.joinButton', { group: preview.groupName })}
                      </Text>
                    </Button>
                  ) : (
                    <>
                      <AppleSignInButton
                        serverSupported={appleEnabled}
                        inviteToken={token}
                        onSuccess={async (result) => {
                          await setAuth(result.user, result.token, inviteServer)
                          onDone()
                        }}
                      />

                      {ssoEnabled && (
                        <TouchableOpacity
                          style={[styles.ssoButton, ssoLoading && styles.ssoButtonDisabled]}
                          onPress={handleSsoLogin}
                          disabled={ssoLoading}
                        >
                          <Icon name="key" size={20} color={ssoLoading ? colors.textMuted : colors.textTitle} />
                          <Text style={[styles.ssoButtonText, ssoLoading && styles.ssoButtonTextDisabled]}>
                            {ssoLoading ? t('common.loading') : t('login.loginWithSso', { name: ssoName })}
                          </Text>
                        </TouchableOpacity>
                      )}

                      <Button variant="primary" style={styles.loginButton} onPress={() => setMode('register')}>
                        <Text style={styles.loginButtonText}>{t('invite.createAccountButton')}</Text>
                      </Button>

                      <TouchableOpacity onPress={() => setMode('login')}>
                        <Text style={styles.linkText}>{t('invite.haveAccountLink')}</Text>
                      </TouchableOpacity>

                      {user && (
                        <TouchableOpacity onPress={handleCancel}>
                          <Text style={styles.linkText}>{t('invite.continueToApp')}</Text>
                        </TouchableOpacity>
                      )}
                    </>
                  )}
                </>
              )}

              {mode === 'register' && (
                <>
                  {!preview.email && (
                    <View style={styles.inputGroup}>
                      <Text style={styles.inputLabel}>{t('login.emailLabel')}</Text>
                      <TextInput
                        style={styles.input}
                        value={email}
                        onChangeText={setEmail}
                        placeholder={t('login.emailPlaceholder')}
                        placeholderTextColor={colors.textMuted}
                        autoCapitalize="none"
                        autoCorrect={false}
                        keyboardType="email-address"
                        textContentType="emailAddress"
                      />
                    </View>
                  )}
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{t('invite.nameLabel')}</Text>
                    <TextInput
                      style={styles.input}
                      value={name}
                      onChangeText={setName}
                      placeholder={t('invite.namePlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      textContentType="name"
                    />
                  </View>
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{t('invite.newPasswordLabel')}</Text>
                    <TextInput
                      style={styles.input}
                      value={password}
                      onChangeText={setPassword}
                      placeholder={t('login.passwordPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      secureTextEntry
                      textContentType="newPassword"
                    />
                  </View>
                  <Button
                    variant="primary"
                    style={[styles.loginButton, submitting && styles.loginButtonDisabled]}
                    onPress={handleRegister}
                    disabled={submitting}
                  >
                    <Text style={styles.loginButtonText}>
                      {submitting ? t('common.loading') : t('invite.createAccountButton')}
                    </Text>
                  </Button>
                  <TouchableOpacity onPress={() => setMode('choose')}>
                    <Text style={styles.linkText}>{t('common.back')}</Text>
                  </TouchableOpacity>
                </>
              )}

              {mode === 'login' && (
                <>
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{t('login.emailLabel')}</Text>
                    <TextInput
                      style={styles.input}
                      value={email}
                      onChangeText={setEmail}
                      placeholder={t('login.emailPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="email-address"
                      textContentType="emailAddress"
                    />
                  </View>
                  <View style={styles.inputGroup}>
                    <Text style={styles.inputLabel}>{t('login.passwordLabel')}</Text>
                    <TextInput
                      style={styles.input}
                      value={password}
                      onChangeText={setPassword}
                      placeholder={t('login.passwordPlaceholder')}
                      placeholderTextColor={colors.textMuted}
                      secureTextEntry
                      textContentType="password"
                    />
                  </View>
                  {codeStep && (
                    <View style={styles.inputGroup}>
                      <Text style={styles.inputLabel}>{t('login.codeLabel')}</Text>
                      <TextInput
                        style={styles.input}
                        value={totpCode}
                        onChangeText={setTotpCode}
                        placeholder="123456"
                        placeholderTextColor={colors.textMuted}
                        textContentType="oneTimeCode"
                        autoComplete="one-time-code"
                        autoCapitalize="none"
                        autoCorrect={false}
                        autoFocus
                      />
                      <Text style={styles.inputLabel}>{t('login.codeHint')}</Text>
                    </View>
                  )}
                  <Button
                    variant="primary"
                    style={[styles.loginButton, submitting && styles.loginButtonDisabled]}
                    onPress={handleLogin}
                    disabled={submitting}
                  >
                    <Text style={styles.loginButtonText}>
                      {submitting ? t('common.loading') : t('login.loginButton')}
                    </Text>
                  </Button>
                  <TouchableOpacity onPress={() => setMode('choose')}>
                    <Text style={styles.linkText}>{t('common.back')}</Text>
                  </TouchableOpacity>
                </>
              )}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  flex: {
    flex: 1,
  },
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    paddingTop: 24,
    paddingBottom: 48,
  },
  logoSection: {
    alignItems: 'center',
    marginBottom: 28,
  },
  title: {
    fontFamily: fonts.black,
    fontSize: 32,
    color: colors.primary,
    letterSpacing: -1.5,
    marginTop: 12,
  },
  stepContainer: {
    width: '100%',
    alignItems: 'center',
  },
  subtitle: {
    fontFamily: fonts.bold,
    fontSize: 19,
    color: colors.textTitle,
    textAlign: 'center',
    marginBottom: 28,
    lineHeight: 26,
  },
  serverNotice: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
    marginTop: -16,
    marginBottom: 24,
    lineHeight: 20,
  },
  errorText: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textMuted,
    textAlign: 'center',
    marginBottom: 24,
    lineHeight: 22,
  },
  inputGroup: {
    width: '100%',
    marginBottom: 20,
  },
  inputLabel: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.textTitle,
    marginBottom: 8,
  },
  input: {
    width: '100%',
    height: 52,
    borderRadius: radii.input,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    paddingHorizontal: 16,
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textTitle,
  },
  loginButton: {
    width: '100%',
    height: 56,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
    ...elevation.panel,
  },
  loginButtonDisabled: {
    opacity: 0.6,
  },
  loginButtonText: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.white,
  },
  ssoButton: {
    width: '100%',
    height: 56,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    ...elevation.panel,
    marginBottom: 16,
  },
  ssoButtonDisabled: {
    backgroundColor: colors.bg,
    shadowOpacity: 0,
    elevation: 0,
  },
  ssoButtonText: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  ssoButtonTextDisabled: {
    color: colors.textMuted,
  },
  linkText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.primary,
    marginTop: 4,
    paddingVertical: 8,
  },
})
