import React, { useState } from 'react'
import { StyleSheet, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native'
import { Image } from 'expo-image'

import { colors } from '@/constants/colors'
import { fonts } from '@/constants/fonts'
import type { MapCoordinateSystem } from '@famlin/api-client'
import { fromWgs84 } from '@/utils/coordinates'
import { nominatimUserAgent as famlinUserAgent } from '@/utils/geocode'
import { STATIC_MAP_ZOOM, TILE_SIZE, staticMapTiles } from '@/utils/staticMap'
import { MARKER_ICON_2X } from '@/vendor/leaflet.generated'

interface StaticMapProps {
  // Leaflet URL template from the server's map setting (useMapConfig).
  tileUrl: string
  // Plain-text credit (mapAttributionText).
  attribution: string
  latitude: number
  longitude: number
  // Coordinate system of the tile server (maps config). Latitude/longitude
  // props stay WGS-84.
  coordinateSystem?: MapCoordinateSystem
  style?: StyleProp<ViewStyle>
}

// The tile servers see the same origin LeafletMap's WebView sends
// (MAP_BASE_URL there): OpenStreetMap's usage policy asks for an identifying
// Referer and User-Agent.
const TILE_HEADERS = { Referer: 'https://famlin.app/', 'User-Agent': famlinUserAgent() }
// Leaflet's default marker: 25×41, its tip at (12, 41).
const MARKER = { width: 25, height: 41, anchorX: 12, anchorY: 41 }

// A non-interactive map preview drawn from plain map tiles with expo-image,
// for places that only show where a post was made (feed cards, post detail).
// Unlike LeafletMap it needs no WebView per map, and its tiles share
// expo-image's memory/disk cache, so a feed of posts from the same area loads
// each tile once. It renders straight from its props, so a recycled feed cell
// can never keep showing the previous post's map.
export function StaticMap({
  tileUrl,
  attribution,
  latitude,
  longitude,
  coordinateSystem = 'wgs84',
  style,
}: StaticMapProps) {
  const [size, setSize] = useState({ width: 0, height: 0 })
  const center = fromWgs84(latitude, longitude, coordinateSystem)
  const tiles = staticMapTiles(tileUrl, center.latitude, center.longitude, size.width, size.height, STATIC_MAP_ZOOM)

  function handleLayout(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout
    const next = { width: Math.round(width), height: Math.round(height) }
    if (next.width !== size.width || next.height !== size.height) setSize(next)
  }

  return (
    <View style={[styles.container, style]} onLayout={handleLayout} testID="static-map">
      {tiles.map((tile) => (
        <Image
          key={tile.url}
          // Tile URLs carry no rotating token, so the URL itself is the key.
          source={{ uri: tile.url, headers: TILE_HEADERS, cacheKey: tile.url }}
          style={[styles.tile, { left: tile.left, top: tile.top }]}
          cachePolicy="memory-disk"
          recyclingKey={tile.url}
          transition={100}
          testID="static-map-tile"
        />
      ))}
      {size.width > 0 && (
        <Image
          source={{ uri: MARKER_ICON_2X }}
          style={[styles.marker, { left: size.width / 2 - MARKER.anchorX, top: size.height / 2 - MARKER.anchorY }]}
          contentFit="contain"
        />
      )}
      {!!attribution && (
        <View style={styles.attribution} pointerEvents="none">
          <Text style={styles.attributionText} numberOfLines={1}>
            {attribution}
          </Text>
        </View>
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  container: {
    overflow: 'hidden',
    // Leaflet's background while tiles load.
    backgroundColor: '#ddd',
  },
  tile: {
    position: 'absolute',
    width: TILE_SIZE,
    height: TILE_SIZE,
  },
  marker: {
    position: 'absolute',
    width: MARKER.width,
    height: MARKER.height,
  },
  attribution: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    maxWidth: '100%',
    paddingHorizontal: 5,
    paddingVertical: 1,
    backgroundColor: 'rgba(255,255,255,0.8)',
  },
  attributionText: {
    fontFamily: fonts.regular,
    fontSize: 10,
    color: colors.textTitle,
  },
})
