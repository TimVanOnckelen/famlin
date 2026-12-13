import { api } from './client'

// How this server wants maps drawn (server feature `mapSettings`). An admin
// can keep OpenStreetMap (the default), point every client at their own tile
// server, or turn maps off so no client contacts a map service at all.
export type MapProvider = 'openstreetmap' | 'custom' | 'off'

export interface MapConfig {
  provider: MapProvider
  // Leaflet URL template ({z}/{x}/{y}, optional {s}/{r}); null when off.
  tileUrl: string | null
  // Plain text, never HTML; null when off or when no credit was given.
  attribution: string | null
  // Nominatim-compatible base URL for place names; null = no lookup.
  geocodingUrl: string | null
}

// What a server without `mapSettings` does: OpenStreetMap, as before.
export const DEFAULT_MAP_CONFIG: MapConfig = {
  provider: 'openstreetmap',
  tileUrl: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
  attribution: '© OpenStreetMap contributors',
  geocodingUrl: 'https://nominatim.openstreetmap.org',
}

export async function fetchMapConfig(): Promise<MapConfig> {
  // requires-feature: mapSettings
  const response = await api.get<MapConfig>('/maps/config')
  return response.data
}

// A link to the place on openstreetmap.org, only when the server uses
// OpenStreetMap: with a custom server or maps off, opening it would send the
// location to a service the admin chose not to use.
export function openStreetMapLink(config: MapConfig, latitude: number, longitude: number): string | null {
  if (config.provider !== 'openstreetmap') return null
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=16/${latitude}/${longitude}`
}
