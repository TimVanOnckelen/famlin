import { api } from './client'

// How this server wants maps drawn (server feature `mapSettings`). An admin
// can keep OpenStreetMap (the default), point every client at their own tile
// server, or turn maps off so no client contacts a map service at all.
export type MapProvider = 'openstreetmap' | 'custom' | 'off'

// Coordinate system expected by a custom tile server or geocoder. Posts are
// always stored as WGS-84; clients convert only for custom maps and only in
// the region where these providers shift coordinates. Missing or unrecognized
// values are treated as 'wgs84'.
export type MapCoordinateSystem = 'wgs84' | 'gcj02' | 'bd09'

export interface MapConfig {
  provider: MapProvider
  // Leaflet URL template ({z}/{x}/{y}, optional {s}/{r}); null when off.
  tileUrl: string | null
  // Plain text, never HTML; null when off or when no credit was given.
  attribution: string | null
  // Nominatim-compatible base URL for place names; null = no lookup.
  geocodingUrl: string | null
  // Coordinate system for tile URLs; always 'wgs84' on OpenStreetMap/off.
  tileCoordinateSystem: MapCoordinateSystem
  // Coordinate system for geocoding lookups; always 'wgs84' on OpenStreetMap/off.
  geocodingCoordinateSystem: MapCoordinateSystem
}

// What a server without `mapSettings` does: OpenStreetMap, as before.
export const DEFAULT_MAP_CONFIG: MapConfig = {
  provider: 'openstreetmap',
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors',
  geocodingUrl: 'https://nominatim.openstreetmap.org',
  tileCoordinateSystem: 'wgs84',
  geocodingCoordinateSystem: 'wgs84',
}

function normalizeCoordinateSystem(value: unknown): MapCoordinateSystem {
  return value === 'gcj02' || value === 'bd09' ? value : 'wgs84'
}

export async function fetchMapConfig(): Promise<MapConfig> {
  // requires-feature: mapSettings
  const response = await api.get<MapConfig>('/maps/config')
  const data = response.data
  // Older servers omit the coordinate systems and a newer server may send one
  // this client doesn't know: normalize anything unrecognized to WGS-84 so an
  // unknown value never causes a silent coordinate shift.
  return {
    ...data,
    tileCoordinateSystem: normalizeCoordinateSystem(data.tileCoordinateSystem),
    geocodingCoordinateSystem: normalizeCoordinateSystem(data.geocodingCoordinateSystem),
  }
}

// A link to the place on openstreetmap.org, only when the server uses
// OpenStreetMap: with a custom server or maps off, opening it would send the
// location to a service the admin chose not to use.
export function openStreetMapLink(config: MapConfig, latitude: number, longitude: number): string | null {
  if (config.provider !== 'openstreetmap') return null
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`
}
