import React, { useEffect, useRef, useState } from 'react'
import { Linking, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'
import { CameraView, useCameraPermissions } from 'expo-camera'
import { useTranslation } from 'react-i18next'

import { Icon } from '@/components/Icon'
import { colors } from '@/constants/colors'
import { parseConnectQr } from '@/utils/connectQr'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'

interface QrScannerModalProps {
  visible: boolean
  onClose: () => void
  /** Called once with the value `parse` accepted (by default the server origin of a Famlin connect QR). */
  onScanned: (value: string) => void
  /** Turns a scanned QR text into a value, or null when it isn't a code this scan expects. */
  parse?: (data: string) => string | null
  title?: string
  hint?: string
}

export function QrScannerModal({
  visible,
  onClose,
  onScanned,
  parse = parseConnectQr,
  title,
  hint,
}: QrScannerModalProps) {
  const { t } = useTranslation()
  const [permission, requestPermission] = useCameraPermissions()
  const [invalid, setInvalid] = useState(false)
  const handledRef = useRef(false)
  const invalidTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!visible) return
    handledRef.current = false
    setInvalid(false)
    if (permission && !permission.granted && permission.canAskAgain) {
      requestPermission()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  useEffect(
    () => () => {
      if (invalidTimer.current) clearTimeout(invalidTimer.current)
    },
    []
  )

  function handleScan({ data }: { data: string }) {
    if (handledRef.current) return
    const server = parse(data)
    if (!server) {
      // Keep scanning, but tell the user this wasn't a Famlin code.
      setInvalid(true)
      if (invalidTimer.current) clearTimeout(invalidTimer.current)
      invalidTimer.current = setTimeout(() => setInvalid(false), 2500)
      return
    }
    handledRef.current = true
    onScanned(server)
  }

  const denied = permission && !permission.granted && !permission.canAskAgain

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <Text style={styles.title}>{title ?? t('connect.scanTitle')}</Text>
          <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel={t('common.cancel')}>
            <Icon name="x" size={26} color={colors.white} />
          </TouchableOpacity>
        </View>

        {permission?.granted ? (
          <View style={styles.cameraWrap}>
            <CameraView
              style={StyleSheet.absoluteFill}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={handleScan}
            />
            <View style={styles.frame} pointerEvents="none" />
          </View>
        ) : (
          <View style={styles.message}>
            <Icon name="camera" size={40} color={colors.white} />
            <Text style={styles.messageText}>{denied ? t('connect.cameraDenied') : t('connect.cameraRequesting')}</Text>
            {denied && (
              <TouchableOpacity style={styles.button} onPress={() => Linking.openSettings()}>
                <Text style={styles.buttonText}>{t('connect.openSettings')}</Text>
              </TouchableOpacity>
            )}
            {!denied && permission && !permission.granted && (
              <TouchableOpacity style={styles.button} onPress={() => requestPermission()}>
                <Text style={styles.buttonText}>{t('connect.allowCamera')}</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        <Text style={[styles.hint, invalid && styles.hintInvalid]}>
          {invalid ? t('connect.invalidCode') : (hint ?? t('connect.scanHint'))}
        </Text>
      </SafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  title: { fontFamily: fonts.extrabold, fontSize: 20, color: colors.white },
  cameraWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  frame: {
    width: 240,
    height: 240,
    borderRadius: radii.xxxl,
    borderWidth: 3,
    borderColor: colors.white,
  },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, gap: 16 },
  messageText: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.white,
    textAlign: 'center',
    lineHeight: 22,
  },
  button: {
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: radii.pill,
    backgroundColor: colors.primary,
  },
  buttonText: { fontFamily: fonts.bold, fontSize: 16, color: colors.white },
  hint: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.white,
    textAlign: 'center',
    paddingHorizontal: 32,
    paddingVertical: 20,
  },
  hintInvalid: { color: '#ffb4a8' },
})
