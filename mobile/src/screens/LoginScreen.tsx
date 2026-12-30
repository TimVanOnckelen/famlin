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
  Animated,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import * as WebBrowser from 'expo-web-browser'
import Constants from 'expo-constants'
import { useTranslation } from 'react-i18next'

import { Icon } from '@/components/Icon'
import { AppleSignInButton } from '@/components/AppleSignInButton'
import { PhotoCollage } from '@/components/PhotoCollage'
import { colors } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { fonts } from '@/constants/fonts'
import { elevation } from '@/constants/elevation'
import { useAuthStore } from '@/stores/authStore'
import { fetchOidcConfig, loginWithPassword, OidcConfig } from '@/api/auth'
import { fetchPasskeyConfig, twoFactorErrorCode } from '@famlin/api-client'
import { performPasskeyLogin, PasskeyCancelledError } from '@/utils/passkeyLogin'
import { performOidcLogin, OidcCancelledError } from '@/utils/oidcLogin'
import { useAppleSignInAvailable } from '@/utils/appleLogin'
import { getServerUrl, setLanguage, setServerUrl as persistServerUrl } from '@/utils/storage'
import { SUPPORTED_LANGUAGES, SupportedLanguage } from '@/i18n'
import { setApiBaseUrl } from '@/api/client'
import { LoginBackground } from '@/components/LoginBackground'
import { getBranding } from '@/branding'
import { QrScannerModal } from '@/components/QrScannerModal'
import { serverHostLabel } from '@/utils/connectQr'
import { usePendingConnectStore } from '@/stores/pendingConnectStore'
import { Button } from '@/components/style/Button'

WebBrowser.maybeCompleteAuthSession()

type Step = 'server' | 'credentials'

// Public help page — what Famlin is, how to get a server address, and how to
// reach the developer. Also the App Store listing's support URL.
const SUPPORT_URL = 'https://famlin.app/support/'

function normalizeServerUrl(url: string): string {
  let trimmed = url.trim()
  if (!trimmed) return ''
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = `https://${trimmed}`
  }
  return trimmed.replace(/\/$/, '')
}

export function LoginScreen() {
  const { t, i18n } = useTranslation()
  const { setAuth } = useAuthStore()
  const [step, setStep] = useState<Step>('server')
  const [serverUrl, setServerUrlInput] = useState('')
  const [ssoConfig, setSsoConfig] = useState<OidcConfig | null>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  // The second step of an account with two-step verification, shown once
  // the server asks for it.
  const [codeStep, setCodeStep] = useState(false)
  // Where the server's passkeys work, null while its admin has them off.
  const [passkeyOrigin, setPasskeyOrigin] = useState<string | null>(null)
  const [isPasskeyLoading, setIsPasskeyLoading] = useState(false)
  const [totpCode, setTotpCode] = useState('')
  const passwordInputRef = useRef<React.ComponentRef<typeof TextInput>>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isSsoLoading, setIsSsoLoading] = useState(false)
  const [isCheckingServer, setIsCheckingServer] = useState(false)
  const [scannerOpen, setScannerOpen] = useState(false)
  const pendingConnectServer = usePendingConnectStore((state) => state.server)

  const appleAvailable = useAppleSignInAvailable()
  const showApple = appleAvailable && !!ssoConfig?.appleSignInEnabled

  const fadeAnim = useRef(new Animated.Value(0)).current

  useEffect(() => {
    getServerUrl().then((stored) => {
      if (stored) {
        setServerUrlInput(stored)
      }
    })
  }, [])

  useEffect(() => {
    fadeAnim.setValue(0)
    Animated.timing(fadeAnim, {
      toValue: 1,
      duration: 260,
      useNativeDriver: true,
    }).start()
  }, [step])

  async function connectToServer(address: string) {
    const normalized = normalizeServerUrl(address)
    if (!normalized) {
      Alert.alert(t('login.alerts.serverAddressMissingTitle'), t('login.alerts.serverAddressMissingMessage'))
      return
    }

    setApiBaseUrl(normalized)
    setIsCheckingServer(true)
    try {
      const config = await fetchOidcConfig()
      setSsoConfig(config)
      // Passkeys: only where the server's admin switched them on. A server
      // from before passkeys answers 404, which simply hides the button.
      setPasskeyOrigin(
        await fetchPasskeyConfig()
          .then((passkeys) => (passkeys.enabled && passkeys.origin ? passkeys.origin : null))
          .catch(() => null)
      )
      setServerUrlInput(normalized)
      await persistServerUrl(normalized)
      setStep('credentials')
    } catch (err: any) {
      Alert.alert(t('login.alerts.serverUnreachableTitle'), t('login.alerts.serverUnreachableMessage'))
    } finally {
      setIsCheckingServer(false)
    }
  }

  function handleContinue() {
    return connectToServer(serverUrl)
  }

  // A server handed over by a `famlin://connect` link or the in-app QR
  // scanner: prefill it and run the same server check as typing it in. We're
  // signed out here, so there is no session that could be sent anywhere.
  useEffect(() => {
    if (!pendingConnectServer) return
    usePendingConnectStore.getState().clear()
    setScannerOpen(false)
    // Links and scans are untrusted input: a crafted one could point at a
    // phishing server. Prefill, then ask before the credentials step.
    const server = pendingConnectServer
    setServerUrlInput(server)
    Alert.alert(
      t('connect.confirmTitle', { host: serverHostLabel(server) }),
      t('connect.confirmMessage', { host: serverHostLabel(server) }),
      [
        { text: t('common.cancel'), style: 'cancel' },
        { text: t('connect.confirmConnect'), onPress: () => connectToServer(server) },
      ]
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingConnectServer])

  function handleChangeServer() {
    setStep('server')
  }

  async function handlePasskeyLogin() {
    if (!passkeyOrigin) return
    setApiBaseUrl(serverUrl)
    setIsPasskeyLoading(true)
    try {
      const loginResult = await performPasskeyLogin(passkeyOrigin)
      await setAuth(loginResult.user, loginResult.token, serverUrl)
    } catch (err: any) {
      if (err instanceof PasskeyCancelledError) return
      Alert.alert(t('login.alerts.loginFailedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setIsPasskeyLoading(false)
    }
  }

  async function handleSsoLogin() {
    setApiBaseUrl(serverUrl)
    setIsSsoLoading(true)
    try {
      const config = ssoConfig ?? (await fetchOidcConfig())
      if (!config.enabled) {
        Alert.alert(t('login.alerts.loginFailedTitle'), t('login.ssoNotConfigured'))
        return
      }

      const loginResult = await performOidcLogin(config)
      await setAuth(loginResult.user, loginResult.token, serverUrl)
    } catch (err: any) {
      if (err instanceof OidcCancelledError) return
      Alert.alert(t('login.alerts.loginFailedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setIsSsoLoading(false)
    }
  }

  async function handlePasswordLogin() {
    if (!email.trim() || !password) {
      Alert.alert(t('login.alerts.loginFailedTitle'), t('login.alerts.enterEmailAndPassword'))
      return
    }

    setApiBaseUrl(serverUrl)
    setIsLoading(true)
    try {
      const result = await loginWithPassword(email.trim(), password, undefined, totpCode.trim() || undefined)
      await setAuth(result.user, result.token, serverUrl)
    } catch (err: any) {
      // The password was right and the account has two-step verification:
      // show the code field and let them sign in again with it.
      if (twoFactorErrorCode(err) === 'twoFactorRequired' && !codeStep) {
        setCodeStep(true)
        return
      }
      Alert.alert(t('login.alerts.loginFailedTitle'), err.response?.data?.error || err.message || t('common.tryAgain'))
    } finally {
      setIsLoading(false)
    }
  }

  async function handleLanguageChange(lang: SupportedLanguage) {
    await i18n.changeLanguage(lang)
    await setLanguage(lang)
  }

  return (
    <SafeAreaView style={styles.container}>
      <LoginBackground />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView
          style={styles.flex}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.logoSection}>
            <PhotoCollage />
            <Text style={styles.title}>{getBranding()?.name ?? t('common.appName')}</Text>
            <Text style={styles.subtitle}>{t('login.subtitle')}</Text>
          </View>

          <View style={styles.stepDots}>
            <View style={[styles.stepDot, styles.stepDotActive]} />
            <View style={[styles.stepDot, step === 'credentials' && styles.stepDotActive]} />
          </View>

          {step === 'server' ? (
            <Animated.View style={[styles.stepContainer, { opacity: fadeAnim }]}>
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>{t('login.serverLabel')}</Text>
                <TextInput
                  style={styles.input}
                  value={serverUrl}
                  onChangeText={setServerUrlInput}
                  placeholder={t('login.serverPlaceholder')}
                  placeholderTextColor={colors.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  textContentType="URL"
                  returnKeyType="go"
                  onSubmitEditing={handleContinue}
                />
                <Text style={styles.inputHint}>{t('login.serverHint')}</Text>
                {/* Famlin has no central sign-up, so someone arriving without a
                  server address (a new relative, an app reviewer) has no way
                  forward from this screen alone — this is that way out. */}
                <TouchableOpacity onPress={() => WebBrowser.openBrowserAsync(SUPPORT_URL)}>
                  <Text style={styles.helpLink}>{t('login.needHelp')}</Text>
                </TouchableOpacity>
              </View>

              <Button
                variant="primary"
                style={[styles.loginButton, isCheckingServer && styles.loginButtonDisabled]}
                onPress={handleContinue}
                disabled={isCheckingServer}
              >
                <Text style={styles.loginButtonText}>
                  {isCheckingServer ? t('common.loading') : t('login.continueButton')}
                </Text>
              </Button>

              <TouchableOpacity
                style={styles.scanButton}
                onPress={() => setScannerOpen(true)}
                disabled={isCheckingServer}
                accessibilityRole="button"
              >
                <Icon name="camera" size={18} color={colors.primary} />
                <Text style={styles.scanButtonText}>{t('connect.scanButton')}</Text>
              </TouchableOpacity>
            </Animated.View>
          ) : (
            <Animated.View style={[styles.stepContainer, { opacity: fadeAnim }]}>
              <TouchableOpacity style={styles.serverChip} onPress={handleChangeServer}>
                <Icon name="server" size={13} color={colors.textMuted} />
                <Text style={styles.serverChipText} numberOfLines={1}>
                  {serverUrl}
                </Text>
                <Text style={styles.serverChipEdit}>{t('login.changeServer')}</Text>
              </TouchableOpacity>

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
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => passwordInputRef.current?.focus()}
                />
              </View>

              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>{t('login.passwordLabel')}</Text>
                <TextInput
                  ref={passwordInputRef}
                  style={styles.input}
                  value={password}
                  onChangeText={setPassword}
                  placeholder={t('login.passwordPlaceholder')}
                  placeholderTextColor={colors.textMuted}
                  secureTextEntry
                  textContentType="password"
                  autoCapitalize="none"
                  autoCorrect={false}
                  returnKeyType="go"
                  onSubmitEditing={() => {
                    if (!isLoading) handlePasswordLogin()
                  }}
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
                    returnKeyType="go"
                    onSubmitEditing={() => {
                      if (!isLoading) handlePasswordLogin()
                    }}
                  />
                  <Text style={styles.codeHint}>{t('login.codeHint')}</Text>
                </View>
              )}

              <Button
                variant="primary"
                style={[styles.loginButton, isLoading && styles.loginButtonDisabled]}
                onPress={handlePasswordLogin}
                disabled={isLoading}
              >
                <Text style={styles.loginButtonText}>{isLoading ? t('common.loading') : t('login.loginButton')}</Text>
              </Button>

              {(ssoConfig?.enabled || showApple || passkeyOrigin) && (
                <View style={styles.divider}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>{t('common.or')}</Text>
                  <View style={styles.dividerLine} />
                </View>
              )}

              {/* Sign in with Apple sits alongside the SSO option, not below
                it, since guideline 4.8 wants it offered as an equivalent
                choice wherever a third-party login is offered. */}
              <AppleSignInButton
                serverSupported={!!ssoConfig?.appleSignInEnabled}
                onSuccess={(result) => setAuth(result.user, result.token, serverUrl)}
              />

              {passkeyOrigin && (
                <TouchableOpacity
                  style={[styles.ssoButton, isPasskeyLoading && styles.ssoButtonDisabled]}
                  onPress={handlePasskeyLogin}
                  disabled={isPasskeyLoading}
                  accessibilityRole="button"
                >
                  <Icon name="lock" size={20} color={isPasskeyLoading ? colors.textMuted : colors.textTitle} />
                  <Text style={[styles.ssoButtonText, isPasskeyLoading && styles.ssoButtonTextDisabled]}>
                    {isPasskeyLoading ? t('common.loading') : t('login.passkeyButton')}
                  </Text>
                </TouchableOpacity>
              )}

              {ssoConfig?.enabled && (
                <TouchableOpacity
                  style={[styles.ssoButton, isSsoLoading && styles.ssoButtonDisabled]}
                  onPress={handleSsoLogin}
                  disabled={isSsoLoading}
                >
                  <Icon name="key" size={20} color={isSsoLoading ? colors.textMuted : colors.textTitle} />
                  <Text style={[styles.ssoButtonText, isSsoLoading && styles.ssoButtonTextDisabled]}>
                    {isSsoLoading ? t('common.loading') : t('login.loginWithSso', { name: ssoConfig?.name })}
                  </Text>
                </TouchableOpacity>
              )}

              <Text style={styles.hint}>{t('login.invitationOnly')}</Text>
            </Animated.View>
          )}

          {/* Before sign-in there's no Profile tab yet, so the device-language
            default needs its own way out here. */}
          <View style={styles.languageRow} accessibilityRole="radiogroup" accessibilityLabel={t('profile.language')}>
            {SUPPORTED_LANGUAGES.map((lang) => {
              const selected = i18n.language === lang
              return (
                <TouchableOpacity
                  key={lang}
                  style={[styles.languageChip, selected && styles.languageChipSelected]}
                  onPress={() => handleLanguageChange(lang)}
                  accessibilityRole="radio"
                  accessibilityState={{ selected }}
                >
                  <Text style={[styles.languageChipText, selected && styles.languageChipTextSelected]}>
                    {t(`profile.languages.${lang}`)}
                  </Text>
                </TouchableOpacity>
              )
            })}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <QrScannerModal
        visible={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onScanned={(server) => usePendingConnectStore.getState().setServer(server)}
      />
      <Text style={styles.appVersion}>
        {t('profile.version', { version: Constants.expoConfig?.version ?? t('common.unknown') })}
      </Text>
    </SafeAreaView>
  )
}

const styles = StyleSheet.create({
  appVersion: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    paddingVertical: 12,
    textAlign: 'center',
  },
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
    alignSelf: 'stretch',
    alignItems: 'center',
    marginBottom: 28,
  },
  title: {
    fontFamily: fonts.black,
    fontSize: 40,
    color: colors.primary,
    letterSpacing: -2,
    marginTop: 16,
  },
  subtitle: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textMuted,
    marginTop: 8,
  },
  stepDots: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 28,
  },
  stepDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.border,
  },
  stepDotActive: {
    backgroundColor: colors.primary,
    width: 20,
  },
  stepContainer: {
    width: '100%',
    alignItems: 'center',
  },
  serverChip: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: colors.primaryTint,
    borderRadius: radii.input,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 24,
  },
  serverChipText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
  },
  serverChipEdit: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.primary,
  },
  illustration: {
    width: 230,
    height: 140,
    borderRadius: radii.xxl,
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 52,
    borderWidth: 1,
    borderColor: colors.border,
  },
  illustrationLabel: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: colors.textMuted,
    backgroundColor: colors.surface,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.xsm,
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
  codeHint: {
    fontFamily: fonts.regular,
    fontSize: 13,
    color: colors.textMuted,
    marginTop: 8,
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
  inputHint: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 8,
    lineHeight: 17,
  },
  helpLink: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.primary,
    marginTop: 10,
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
  scanButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 8,
  },
  scanButtonText: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.primary,
  },
  loginButtonDisabled: {
    opacity: 0.6,
  },
  loginButtonText: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.white,
  },
  divider: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
    gap: 12,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.border,
  },
  dividerText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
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
    marginBottom: 20,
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
  hint: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textMuted,
    textAlign: 'center',
    lineHeight: 20,
  },
  languageRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
    marginTop: 28,
  },
  languageChip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: radii.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  languageChipSelected: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryTint,
  },
  languageChipText: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.textMuted,
  },
  languageChipTextSelected: {
    color: colors.primary,
  },
})
