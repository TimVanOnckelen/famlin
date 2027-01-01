import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('../client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

import { api } from '../client'
import { DEFAULT_MAP_CONFIG, fetchMapConfig, openStreetMapLink, type MapConfig } from '../index'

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
    const off: MapConfig = {
      ...DEFAULT_MAP_CONFIG,
      provider: 'off',
      tileUrl: null,
      attribution: null,
      geocodingUrl: null,
    }
    expect(openStreetMapLink(custom, 51.2, 4.4)).toBeNull()
    expect(openStreetMapLink(off, 51.2, 4.4)).toBeNull()
  })
})

describe('DEFAULT_MAP_CONFIG', () => {
  it('defaults both coordinate systems to WGS-84', () => {
    expect(DEFAULT_MAP_CONFIG.tileCoordinateSystem).toBe('wgs84')
    expect(DEFAULT_MAP_CONFIG.geocodingCoordinateSystem).toBe('wgs84')
  })
})

describe('fetchMapConfig', () => {
  afterEach(() => {
    vi.clearAllMocks()
  })

  it('passes through coordinate systems from a newer server', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        provider: 'custom',
        tileUrl: 'https://t.example/{z}/{x}/{y}.png',
        attribution: null,
        geocodingUrl: null,
        tileCoordinateSystem: 'gcj02',
        geocodingCoordinateSystem: 'bd09',
      },
    })
    await expect(fetchMapConfig()).resolves.toMatchObject({
      provider: 'custom',
      tileCoordinateSystem: 'gcj02',
      geocodingCoordinateSystem: 'bd09',
    })
  })

  it('normalizes missing coordinate systems from an older server to wgs84', async () => {
    vi.mocked(api.get).mockResolvedValue({
      data: {
        provider: 'custom',
        tileUrl: 'https://t.example/{z}/{x}/{y}.png',
        attribution: null,
        geocodingUrl: 'https://geo.example.com',
      },
    })
    await expect(fetchMapConfig()).resolves.toMatchObject({
      provider: 'custom',
      tileCoordinateSystem: 'wgs84',
      geocodingCoordinateSystem: 'wgs84',
    })
  })

  it('normalizes unknown coordinate systems to wgs84', async () => {
    for (const value of ['gcj03', 'bd-09', '', 'wgs-84', 123, null]) {
      vi.mocked(api.get).mockResolvedValue({
        data: {
          provider: 'custom',
          tileUrl: 'https://t.example/{z}/{x}/{y}.png',
          attribution: null,
          geocodingUrl: null,
          tileCoordinateSystem: value,
          geocodingCoordinateSystem: value,
        },
      })
      await expect(fetchMapConfig()).resolves.toMatchObject({
        tileCoordinateSystem: 'wgs84',
        geocodingCoordinateSystem: 'wgs84',
      })
    }
  })
})
