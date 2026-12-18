// Location maps (post location previews and the mobile location picker).
// Members' devices load map tiles and place names straight from a tile/
// geocoding service, so these settings decide which third party, if any,
// learns roughly where a post was made. See "Maps and places" in
// docs/docs/security.md.
import type { ServerSettings } from './settings.js'

export const MAP_PROVIDERS = ['openstreetmap', 'custom', 'off'] as const
export type MapProvider = (typeof MAP_PROVIDERS)[number]

export const OSM_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const OSM_ATTRIBUTION = '© OpenStreetMap contributors'
export const OSM_GEOCODING_URL = 'https://nominatim.openstreetmap.org'

export const MAX_MAP_URL_LENGTH = 500
export const MAX_MAP_ATTRIBUTION_LENGTH = 200

// Leaflet's tile placeholders. Replaced with a digit before parsing, since
// braces aren't valid in a URL.
const TILE_PLACEHOLDER = /\{(z|x|y|s|r)\}/g

// An https tile URL template carrying {z}, {x} and {y}; {s} and {r} are
// optional. https only: the apps load it in a page that is itself https.
export function isValidTileUrl(value: string): boolean {
  if (value.length > MAX_MAP_URL_LENGTH || /\s/.test(value)) return false
  if (!['{z}', '{x}', '{y}'].every((p) => value.includes(p))) return false
  const filled = value.replace(TILE_PLACEHOLDER, '0')
  if (/[{}]/.test(filled) || !URL.canParse(filled)) return false
  const url = new URL(filled)
  return url.protocol === 'https:' && !url.username && !url.password && !url.hash
}

// The base URL of a Nominatim-compatible service: clients append
// `/reverse?format=jsonv2&lat=…&lon=…`, so no query string or fragment.
export function isValidGeocodingUrl(value: string): boolean {
  if (value.length > MAX_MAP_URL_LENGTH || !URL.canParse(value)) return false
  const url = new URL(value)
  return url.protocol === 'https:' && !url.search && !url.hash && !url.username && !url.password
}

export interface MapConfig {
  provider: MapProvider
  // null whenever no map is shown (provider off).
  tileUrl: string | null
  // Plain text, never HTML.
  attribution: string | null
  // A Nominatim-compatible base URL, or null: no place-name lookups.
  geocodingUrl: string | null
}

// What clients should do. Fails closed: a `custom` provider without a valid
// tile URL shows no map rather than falling back to OpenStreetMap, since
// whoever chose custom didn't want traffic going there.
export function resolveMapConfig(
  settings: Pick<ServerSettings, 'mapProvider' | 'mapTileUrl' | 'mapAttribution' | 'mapGeocodingUrl'>
): MapConfig {
  if (settings.mapProvider === 'openstreetmap') {
    return {
      provider: 'openstreetmap',
      tileUrl: OSM_TILE_URL,
      attribution: OSM_ATTRIBUTION,
      geocodingUrl: OSM_GEOCODING_URL,
    }
  }
  if (settings.mapProvider === 'custom' && isValidTileUrl(settings.mapTileUrl)) {
    return {
      provider: 'custom',
      tileUrl: settings.mapTileUrl,
      attribution: settings.mapAttribution.trim().slice(0, MAX_MAP_ATTRIBUTION_LENGTH) || null,
      geocodingUrl: isValidGeocodingUrl(settings.mapGeocodingUrl) ? settings.mapGeocodingUrl.replace(/\/+$/, '') : null,
    }
  }
  return { provider: 'off', tileUrl: null, attribution: null, geocodingUrl: null }
}
