import Constants from 'expo-constants'

// Nominatim (OpenStreetMap) reverse geocoding — free, no API key, used sparingly
// (only when the user drops or moves a pin). Nominatim's usage policy asks every
// app to identify itself with its name, version and a contact URL.
export function nominatimUserAgent(): string {
  return `Famlin/${Constants.expoConfig?.version ?? 'unknown'} (+https://famlin.app)`
}

export async function reverseGeocode(latitude: number, longitude: number): Promise<string | null> {
  try {
    const response = await fetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${latitude}&lon=${longitude}&zoom=16`,
      { headers: { 'User-Agent': nominatimUserAgent(), Referer: 'https://famlin.app/' } }
    )
    if (!response.ok) return null
    const data = await response.json()
    return data?.display_name || null
  } catch {
    return null
  }
}
