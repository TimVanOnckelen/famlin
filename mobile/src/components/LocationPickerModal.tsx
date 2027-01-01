import React, { useEffect, useState } from 'react'
import { View, Text, StyleSheet, TouchableOpacity, TextInput, Modal, ActivityIndicator } from 'react-native'
import { KeyboardAvoidingSafeAreaView } from '@/components/KeyboardAware'
import * as Location from 'expo-location'
import { useTranslation } from 'react-i18next'

import { colors } from '@/constants/colors'
import { Icon } from '@/components/Icon'
import { LeafletMap } from '@/components/LeafletMap'
import { reverseGeocode } from '@/utils/geocode'
import { fromWgs84, toWgs84 } from '@/utils/coordinates'
import { mapsEnabled, useMapConfig } from '@/hooks/useMapConfig'
import { mapAttributionHtml } from '@/utils/mapConfig'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'
import { elevation } from '../constants/elevation'

const DEFAULT_CENTER = { latitude: 50.8503, longitude: 4.3517 } // Brussels — used when no GPS fix is available yet

export interface PickedLocation {
  latitude: number
  longitude: number
  locationName: string
}

interface LocationPickerModalProps {
  visible: boolean
  initialLocation?: PickedLocation | null
  onCancel: () => void
  onConfirm: (location: PickedLocation) => void
}

export function LocationPickerModal({ visible, initialLocation, onCancel, onConfirm }: LocationPickerModalProps) {
  const { t } = useTranslation()
  const mapConfig = useMapConfig()
  const showMap = mapsEnabled(mapConfig)
  // Whether coords are a real place (GPS, a tap, or the post's own) rather
  // than the default centre. Without a map there's nothing to correct the
  // default with, so Done waits for a real fix.
  const [hasFix, setHasFix] = useState(Boolean(initialLocation))
  const [coords, setCoords] = useState(
    initialLocation ? { latitude: initialLocation.latitude, longitude: initialLocation.longitude } : DEFAULT_CENTER
  )
  const [locationName, setLocationName] = useState(initialLocation?.locationName || '')
  const [locating, setLocating] = useState(false)
  const [geocoding, setGeocoding] = useState(false)

  useEffect(() => {
    if (!visible) return
    if (initialLocation) {
      setCoords({ latitude: initialLocation.latitude, longitude: initialLocation.longitude })
      setLocationName(initialLocation.locationName || '')
      setHasFix(true)
      return
    }
    useCurrentLocation()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible])

  async function useCurrentLocation() {
    try {
      setLocating(true)
      const { status } = await Location.requestForegroundPermissionsAsync()
      if (status !== 'granted') return
      const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced })
      await handlePick({ latitude: position.coords.latitude, longitude: position.coords.longitude })
    } finally {
      setLocating(false)
    }
  }

  async function handlePick(picked: { latitude: number; longitude: number }) {
    setCoords(picked)
    setHasFix(true)
    const geocodingUrl = mapConfig?.geocodingUrl ?? null
    if (!geocodingUrl) return
    setGeocoding(true)
    const name = await reverseGeocode(
      picked.latitude,
      picked.longitude,
      geocodingUrl,
      mapConfig?.geocodingCoordinateSystem ?? 'wgs84'
    )
    setGeocoding(false)
    if (name) setLocationName(name)
  }

  // LeafletMap draws in the tile server's coordinate space; state and saved
  // locations stay WGS-84.
  const tileCoordinateSystem = mapConfig?.tileCoordinateSystem ?? 'wgs84'
  const mapCoords = fromWgs84(coords.latitude, coords.longitude, tileCoordinateSystem)

  function handleMapPick(picked: { latitude: number; longitude: number }) {
    void handlePick(toWgs84(picked.latitude, picked.longitude, tileCoordinateSystem))
  }

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="fullScreen" onRequestClose={onCancel}>
      <KeyboardAvoidingSafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={onCancel}>
            <Text style={styles.headerButton}>{t('common.cancel')}</Text>
          </TouchableOpacity>
          <Text style={styles.headerTitle}>{t('newPost.location.pickerTitle')}</Text>
          <TouchableOpacity
            onPress={() => onConfirm({ ...coords, locationName })}
            disabled={!showMap && !hasFix}
            accessibilityState={{ disabled: !showMap && !hasFix }}
          >
            <Text
              style={[
                styles.headerButton,
                styles.headerButtonPrimary,
                !showMap && !hasFix && styles.headerButtonDisabled,
              ]}
            >
              {t('common.done')}
            </Text>
          </TouchableOpacity>
        </View>

        {showMap ? (
          <View style={styles.mapContainer}>
            <LeafletMap
              tileUrl={mapConfig.tileUrl}
              attributionHtml={mapAttributionHtml(mapConfig)}
              latitude={mapCoords.latitude}
              longitude={mapCoords.longitude}
              interactive
              onPick={handleMapPick}
              style={styles.map}
            />
            <TouchableOpacity style={styles.locateButton} onPress={useCurrentLocation} disabled={locating}>
              {locating ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Icon name="navigation" size={18} color={colors.primary} />
              )}
            </TouchableOpacity>
          </View>
        ) : (
          <View style={styles.noMap}>
            <Icon name="map-pin" size={28} color={colors.textMuted} />
            <Text style={styles.noMapText}>{t('newPost.location.mapsOff')}</Text>
            <TouchableOpacity style={styles.locateRow} onPress={useCurrentLocation} disabled={locating}>
              {locating ? (
                <ActivityIndicator size="small" color={colors.primary} />
              ) : (
                <Icon name="navigation" size={16} color={colors.primary} />
              )}
              <Text style={styles.locateRowText}>{t('newPost.location.useCurrentLocation')}</Text>
            </TouchableOpacity>
            {hasFix && (
              <Text style={styles.noMapText}>
                {t('newPost.location.coordinates', {
                  coordinates: `${coords.latitude.toFixed(5)}, ${coords.longitude.toFixed(5)}`,
                })}
              </Text>
            )}
          </View>
        )}

        <View style={styles.footer}>
          <Text style={styles.label}>{t('newPost.location.nameLabel')}</Text>
          <View style={styles.nameInputRow}>
            <TextInput
              style={styles.nameInput}
              placeholder={t('newPost.location.namePlaceholder')}
              placeholderTextColor={colors.textMuted}
              value={locationName}
              onChangeText={setLocationName}
            />
            {geocoding && <ActivityIndicator size="small" color={colors.textMuted} />}
          </View>
          {showMap && <Text style={styles.hint}>{t('newPost.location.tapHint')}</Text>}
        </View>
      </KeyboardAvoidingSafeAreaView>
    </Modal>
  )
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  header: {
    paddingTop: 12,
    paddingHorizontal: 16,
    paddingBottom: 13,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  headerButton: {
    fontFamily: fonts.semibold,
    fontSize: 16,
    color: colors.textMuted,
  },
  headerButtonPrimary: {
    color: colors.primary,
    fontFamily: fonts.bold,
  },
  headerButtonDisabled: {
    opacity: 0.4,
  },
  noMap: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 12,
    backgroundColor: colors.bg,
  },
  noMapText: {
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: colors.textMuted,
    textAlign: 'center',
  },
  locateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  locateRowText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.primary,
  },
  headerTitle: {
    fontFamily: fonts.bold,
    fontSize: 17,
    color: colors.textTitle,
  },
  mapContainer: {
    flex: 1,
  },
  map: {
    flex: 1,
  },
  locateButton: {
    position: 'absolute',
    bottom: 16,
    right: 16,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  footer: {
    padding: 16,
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  label: {
    fontFamily: fonts.bold,
    fontSize: 13,
    color: colors.textTitle,
  },
  nameInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  nameInput: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.textTitle,
    backgroundColor: colors.bg,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  hint: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.textMuted,
  },
})
