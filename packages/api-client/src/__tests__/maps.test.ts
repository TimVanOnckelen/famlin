import { describe, expect, it } from 'vitest'
import { DEFAULT_MAP_CONFIG, openStreetMapLink, type MapConfig } from '../index'

describe('openStreetMapLink', () => {
  it('links to openstreetmap.org when the server uses OpenStreetMap', () => {
    expect(openStreetMapLink(DEFAULT_MAP_CONFIG, 51.2, 4.4)).toBe(
      'https://www.openstreetmap.org/?mlat=51.2&mlon=4.4#map=16/51.2/4.4'
    )
  })

  it('gives no link for a custom tile server or with maps off', () => {
    const custom: MapConfig = {
      ...DEFAULT_MAP_CONFIG,
      provider: 'custom',
      tileUrl: 'https://t.example/{z}/{x}/{y}.png',
    }
    const off: MapConfig = { provider: 'off', tileUrl: null, attribution: null, geocodingUrl: null }
    expect(openStreetMapLink(custom, 51.2, 4.4)).toBeNull()
    expect(openStreetMapLink(off, 51.2, 4.4)).toBeNull()
  })
})
