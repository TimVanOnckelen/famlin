import React from 'react'
import { View, Text, StyleSheet, TouchableOpacity, Linking } from 'react-native'

import { colors } from '@/constants/colors'
import { Icon } from '@/components/Icon'
import { StaticMap } from '@/components/StaticMap'
import { openStreetMapLink } from '@famlin/api-client'
import { mapsEnabled, useMapConfig } from '@/hooks/useMapConfig'
import { mapAttributionText } from '@/utils/mapConfig'
import { radii } from '../constants/radii'
import { fonts } from '../constants/fonts'

interface PostLocationPreviewProps {
  latitude: number
  longitude: number
  locationName?: string | null
  mapHeight?: number
}

// The post's location: a small, non-interactive map when the server draws
// maps (its own tile server or OpenStreetMap), otherwise just the place name.
// StaticMap draws plain tiles rather than a Leaflet WebView, which is cheap
// enough for a scrolling feed. Only an OpenStreetMap server makes it a link to
// openstreetmap.org; with maps off or a custom tile server nothing here
// contacts OpenStreetMap.
export function PostLocationPreview({ latitude, longitude, locationName, mapHeight = 140 }: PostLocationPreviewProps) {
  const config = useMapConfig()
  const link = config ? openStreetMapLink(config, latitude, longitude) : null

  const content = (
    <>
      {mapsEnabled(config) && (
        <View style={[styles.map, { height: mapHeight }]} pointerEvents="none" testID="post-location-map">
          <StaticMap
            tileUrl={config.tileUrl}
            attribution={mapAttributionText(config)}
            latitude={latitude}
            longitude={longitude}
            coordinateSystem={config.tileCoordinateSystem}
            style={[styles.map, { height: mapHeight }]}
          />
        </View>
      )}
      <View style={styles.labelRow}>
        <Icon name="map-pin" size={14} color={colors.primary} />
        <Text style={styles.labelText} numberOfLines={1}>
          {locationName || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`}
        </Text>
      </View>
    </>
  )

  if (!link) return <View style={styles.container}>{content}</View>
  return (
    <TouchableOpacity
      style={styles.container}
      activeOpacity={0.85}
      onPress={() => Linking.openURL(link).catch(() => {})}
      accessibilityRole="link"
    >
      {content}
    </TouchableOpacity>
  )
}

const styles = StyleSheet.create({
  container: {
    marginBottom: 12,
    borderRadius: radii.input,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  map: {
    width: '100%',
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 8,
    backgroundColor: colors.bg,
  },
  labelText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: colors.textTitle,
  },
})
