import Constants from 'expo-constants'

import { fromWgs84 } from '@/utils/coordinates'

const OSM_GEOCODING_URL = 'https://nominatim.openstreetmap.org'

// Nominatim reverse geocoding — free, no API key, used sparingly (only when
// the user drops or moves a pin). Which Nominatim server is up to the Famlin
// server's map setting: OpenStreetMap's by default, the admin's own, or none.
// Nominatim's usage policy asks every app to identify itself with its name,
// version and a contact URL.
export function nominatimUserAgent(): string {
  return `Famlin/${Constants.expoConfig?.version ?? 'unknown'} (+https://famlin.app)`
}

export async function reverseGeocode(
  latitude: number,
  longitude: number,
  geocodingUrl: string | null = OSM_GEOCODING_URL,
  coordinateSystem: string = 'wgs84'
): Promise<string | null> {
  if (!geocodingUrl) return null
  try {
    // The geocoder may expect GCJ-02 / BD-09 for a custom map provider; the
    // caller's coordinates stay WGS-84.
    const query = fromWgs84(latitude, longitude, coordinateSystem)
    const response = await fetch(
      `${geocodingUrl.replace(/\/+$/, '')}/reverse?format=jsonv2&lat=${query.latitude}&lon=${query.longitude}&zoom=16`,
      { headers: { 'User-Agent': nominatimUserAgent(), Referer: 'https://famlin.app/' } }
    )
    if (!response.ok) return null
    const data = await response.json()
    return data?.display_name || null
  } catch {
    return null
  }
}
