import React, { useEffect, useRef, useState } from 'react'
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import {
  connectPersonalImmich,
  disconnectPersonalImmich,
  finishPersonalImmichSso,
  startPersonalImmichSso,
  testPersonalImmichKey,
  type PersonalImmichConnection,
  type PersonalImmichTestResult,
} from '@famlin/api-client'

import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'
import { Surface } from '@/components/style/Surface'
import { profileSectionStyles } from '@/components/profileSectionStyles'
import { usePersonalImmich } from '@/hooks/usePersonalImmich'
import { openImmichSso } from '@/utils/immichSso'
import { personalImmichErrorMessage, refreshStaleConnection } from '@/utils/personalImmich'

export const IMMICH_PERMISSIONS = ['user.read', 'asset.read', 'asset.view', 'asset.download', 'album.read']

// The member's own Immich account (issue #660).
export function MyImmichSection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { query, scope, connection, showSection } = usePersonalImmich()
  // Only ever held here: not in the query cache, a store or storage.
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState<'sso' | 'test' | 'connect' | 'disconnect' | null>(null)
  const [showKeyForm, setShowKeyForm] = useState(false)
  const [ssoCancelled, setSsoCancelled] = useState(false)
  const [testResult, setTestResult] = useState<PersonalImmichTestResult | null>(null)

  // A finished disconnect changed what posts show.
  const previousStatus = useRef(connection?.status)
  useEffect(() => {
    if (previousStatus.current === 'disconnecting' && connection?.status !== 'disconnecting') {
      queryClient.invalidateQueries({ queryKey: ['posts'] })
      queryClient.invalidateQueries({ queryKey: ['post'] })
    }
    previousStatus.current = connection?.status
  }, [connection?.status])

  if (query.isLoading) return <ActivityIndicator color={colors.primary} />
  if (query.isError && !connection) {
    return (
      <Surface variant="section" style={styles.section}>
        <Text style={styles.description}>{personalImmichErrorMessage(query.error, t)}</Text>
        <Button label={t('common.tryAgain')} onPress={() => void query.refetch()} />
      </Surface>
    )
  }
  if (!connection || !showSection) return null

  const { enabled, ssoAvailable, status, account, keyPreview, sharedCount, disconnect } = connection

  function store(next: PersonalImmichConnection) {
    queryClient.setQueryData(['personal-immich', 'connection', scope], next)
    // The library belongs to whichever account was connected before.
    queryClient.removeQueries({
      predicate: (q) => q.queryKey[0] === 'personal-immich' && q.queryKey[1] !== 'connection',
    })
  }

  async function test() {
    setBusy('test')
    setTestResult(null)
    try {
      setTestResult(await testPersonalImmichKey(apiKey.trim()))
    } catch (error) {
      refreshStaleConnection(queryClient, error)
      Alert.alert(t('common.error'), personalImmichErrorMessage(error, t))
    } finally {
      setBusy(null)
    }
  }

  async function connect() {
    setBusy('connect')
    setTestResult(null)
    try {
      store(await connectPersonalImmich(apiKey.trim()))
      setApiKey('')
    } catch (error) {
      refreshStaleConnection(queryClient, error)
      Alert.alert(t('common.error'), personalImmichErrorMessage(error, t))
    } finally {
      setBusy(null)
    }
  }

  async function connectWithSso() {
    setBusy('sso')
    setSsoCancelled(false)
    setTestResult(null)
    try {
      const { url } = await startPersonalImmichSso('mobile')
      const query = await openImmichSso(url)
      // The browser was closed: nothing to say.
      if (query === null) return
      const refused = new URLSearchParams(query).get('error')
      if (refused === 'access_denied') setSsoCancelled(true)
      else if (refused) Alert.alert(t('common.error'), t('myImmich.errors.immichSsoFailed'))
      else {
        store(await finishPersonalImmichSso(query))
        setApiKey('')
      }
    } catch (error) {
      refreshStaleConnection(queryClient, error)
      Alert.alert(t('common.error'), personalImmichErrorMessage(error, t))
    } finally {
      setBusy(null)
    }
  }

  async function runDisconnect(sharedMedia: 'keep' | 'remove', skipFailed = false) {
    setBusy('disconnect')
    try {
      const next = await disconnectPersonalImmich(sharedMedia, skipFailed)
      store(next)
      // Nothing to copy: done at once, without the 'disconnecting' poll.
      if (next.status !== 'disconnecting') queryClient.invalidateQueries({ queryKey: ['posts'] })
    } catch (error) {
      Alert.alert(t('common.error'), personalImmichErrorMessage(error, t))
    } finally {
      setBusy(null)
    }
  }

  function confirmDisconnect() {
    const cancel = { text: t('common.cancel'), style: 'cancel' as const }
    if (sharedCount === 0) {
      Alert.alert(t('myImmich.disconnectTitle'), t('myImmich.disconnectMessage'), [
        cancel,
        { text: t('myImmich.disconnect'), style: 'destructive', onPress: () => void runDisconnect('keep') },
      ])
      return
    }
    Alert.alert(t('myImmich.disconnectTitle'), t('myImmich.disconnectSharedMessage', { count: sharedCount }), [
      cancel,
      { text: t('myImmich.keep'), onPress: () => void runDisconnect('keep') },
      { text: t('myImmich.remove'), style: 'destructive', onPress: () => void runDisconnect('remove') },
    ])
  }

  function confirmRemove() {
    Alert.alert(t('myImmich.disconnectTitle'), t('myImmich.removeMessage'), [
      { text: t('common.cancel'), style: 'cancel' },
      { text: t('myImmich.remove'), style: 'destructive', onPress: () => void runDisconnect('remove') },
    ])
  }

  const keyForm = (
    <View style={styles.block}>
      <Text style={styles.help}>{t('myImmich.keyInstructions')}</Text>
      {IMMICH_PERMISSIONS.map((permission) => (
        <Text key={permission} style={styles.permission} selectable>
          {permission}
        </Text>
      ))}
      {!ssoAvailable && <Text style={styles.warning}>{t('myImmich.originalWarning')}</Text>}
      <TextInput
        style={styles.input}
        value={apiKey}
        onChangeText={(value) => {
          setApiKey(value)
          setTestResult(null)
        }}
        placeholder={t('myImmich.keyLabel')}
        placeholderTextColor={colors.textMuted}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        textContentType="none"
        accessibilityLabel={t('myImmich.keyLabel')}
      />
      {testResult && (
        <Text style={testResult.ok ? styles.success : styles.error} accessibilityLiveRegion="polite">
          {testResult.ok
            ? t('myImmich.testOk', { name: testResult.account.name, email: testResult.account.email })
            : t(
                testResult.error === 'unreachable'
                  ? 'myImmich.errors.immichUnreachable'
                  : testResult.error === 'unauthorized'
                    ? 'myImmich.errors.immichUnauthorized'
                    : 'myImmich.errors.immichMissingPermissions',
                { permissions: testResult.error === 'missingPermissions' ? testResult.missing.join(', ') : '' }
              )}
        </Text>
      )}
      <Button
        label={t('myImmich.test')}
        onPress={() => void test()}
        disabled={!apiKey.trim() || !!busy}
        loading={busy === 'test'}
      />
      <Button
        primary={!ssoAvailable}
        label={t('myImmich.connect')}
        onPress={() => void connect()}
        disabled={!apiKey.trim() || !!busy}
        loading={busy === 'connect'}
      />
    </View>
  )

  const connectForm = ssoAvailable ? (
    <View style={styles.block}>
      <Text style={styles.warning}>{t('myImmich.originalWarning')}</Text>
      <Button
        primary
        label={t('myImmich.connectSso')}
        onPress={() => void connectWithSso()}
        disabled={!!busy}
        loading={busy === 'sso'}
      />
      {ssoCancelled && (
        <Text style={styles.help} accessibilityLiveRegion="polite">
          {t('myImmich.ssoCancelled')}
        </Text>
      )}
      {showKeyForm ? (
        keyForm
      ) : (
        <Button label={t('myImmich.useApiKey')} onPress={() => setShowKeyForm(true)} disabled={!!busy} />
      )}
    </View>
  ) : (
    keyForm
  )

  const accountDetails = account && (
    <View style={styles.block}>
      <Text style={styles.accountName}>{account.name}</Text>
      <Text style={styles.help}>{account.email}</Text>
      {keyPreview && <Text style={styles.help}>{t('myImmich.keyEnding', { key: keyPreview })}</Text>}
      <Text style={styles.help}>{t('myImmich.sharedCount', { count: sharedCount })}</Text>
    </View>
  )

  const disconnectButton = (
    <Button danger label={t('myImmich.disconnect')} onPress={confirmDisconnect} disabled={!!busy} />
  )

  let body: React.ReactNode
  if (status === 'disconnecting') {
    body = (
      <View style={styles.block}>
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.description}>
          {t(disconnect?.mode === 'remove' ? 'myImmich.removing' : 'myImmich.copying', {
            count: disconnect?.remaining ?? 0,
          })}
        </Text>
      </View>
    )
  } else if (status === 'disconnectFailed') {
    body = (
      <View style={styles.block}>
        <Text style={styles.error}>{t('myImmich.copyFailed', { count: disconnect?.failed ?? 0 })}</Text>
        <Button primary label={t('myImmich.retry')} onPress={() => void runDisconnect('keep')} disabled={!!busy} />
        <Button
          label={t('myImmich.finishWithout')}
          onPress={() => void runDisconnect('keep', true)}
          disabled={!!busy}
        />
        <Button danger label={t('myImmich.remove')} onPress={confirmRemove} disabled={!!busy} />
      </View>
    )
  } else if (!enabled) {
    body = (
      <View style={styles.block}>
        <Text style={styles.description}>{t('myImmich.turnedOff')}</Text>
        {accountDetails}
        {disconnectButton}
      </View>
    )
  } else if (status === 'disconnected') {
    body = (
      <View style={styles.block}>
        <Text style={styles.description}>{t('myImmich.intro')}</Text>
        {connectForm}
      </View>
    )
  } else {
    body = (
      <View style={styles.block}>
        {status === 'reconnect' && (
          <Text style={styles.error}>{t(ssoAvailable ? 'myImmich.reconnectRejected' : 'myImmich.keyRejected')}</Text>
        )}
        {accountDetails}
        {status === 'reconnect' && connectForm}
        {disconnectButton}
      </View>
    )
  }

  return (
    <Surface variant="section" style={styles.section}>
      <Text style={styles.title}>{t('myImmich.title')}</Text>
      {body}
    </Surface>
  )
}

function Button({
  label,
  onPress,
  primary,
  danger,
  disabled,
  loading,
}: {
  label: string
  onPress: () => void
  primary?: boolean
  danger?: boolean
  disabled?: boolean
  loading?: boolean
}) {
  return (
    <TouchableOpacity
      style={[primary ? styles.primaryButton : styles.outlineButton, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled }}
    >
      {loading && <ActivityIndicator size="small" color={primary ? colors.white : colors.primary} />}
      <Text style={primary ? styles.primaryButtonText : danger ? styles.dangerButtonText : styles.outlineButtonText}>
        {label}
      </Text>
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  section: profileSectionStyles.section,
  title: profileSectionStyles.sectionTitle,
  description: profileSectionStyles.sectionDescription,
  block: profileSectionStyles.block,
  help: profileSectionStyles.help,
  primaryButton: profileSectionStyles.primaryButton,
  primaryButtonText: profileSectionStyles.primaryButtonText,
  outlineButton: profileSectionStyles.outlineButton,
  outlineButtonText: profileSectionStyles.outlineButtonText,
  dangerButtonText: profileSectionStyles.dangerButtonText,
  disabled: profileSectionStyles.disabled,
  input: { ...profileSectionStyles.url, fontSize: 14, paddingVertical: 10 },
  permission: { fontFamily: fonts.bold, fontSize: 13, color: colors.textTitle, paddingLeft: 8 },
  warning: { fontFamily: fonts.bold, fontSize: 13, lineHeight: 19, color: colors.danger },
  accountName: { fontFamily: fonts.bold, fontSize: 15, color: colors.textTitle },
  success: { fontFamily: fonts.semibold, fontSize: 13, color: colors.primary },
  error: { fontFamily: fonts.semibold, fontSize: 13, lineHeight: 19, color: colors.danger },
})
