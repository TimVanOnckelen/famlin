import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildTestApp, createUser, authHeader } from './helpers.js'
import { prisma } from '../src/db.js'
import { invalidateSettingsCache } from '../src/services/settings.js'
import {
  OSM_ATTRIBUTION,
  OSM_GEOCODING_URL,
  OSM_TILE_URL,
  isValidGeocodingUrl,
  isValidTileUrl,
  resolveMapConfig,
} from '../src/services/maps.js'

const MAP_KEYS = ['mapProvider', 'mapTileUrl', 'mapAttribution', 'mapGeocodingUrl']
const settings = (overrides: Partial<Parameters<typeof resolveMapConfig>[0]> = {}) => ({
  mapProvider: 'openstreetmap' as const,
  mapTileUrl: '',
  mapAttribution: '',
  mapGeocodingUrl: '',
  ...overrides,
})

describe('map URL validation', () => {
  it('accepts https tile templates with {z}, {x} and {y}', () => {
    expect(isValidTileUrl('https://tiles.example.com/{z}/{x}/{y}.png')).toBe(true)
    expect(isValidTileUrl('https://{s}.tiles.example.com/{z}/{x}/{y}{r}.png?key=abc')).toBe(true)
  })

  it('rejects http, missing placeholders, unknown placeholders and credentials', () => {
    expect(isValidTileUrl('http://tiles.example.com/{z}/{x}/{y}.png')).toBe(false)
    expect(isValidTileUrl('https://tiles.example.com/{z}/{x}.png')).toBe(false)
    expect(isValidTileUrl('https://tiles.example.com/{z}/{x}/{y}/{foo}.png')).toBe(false)
    expect(isValidTileUrl('https://user:pw@tiles.example.com/{z}/{x}/{y}.png')).toBe(false)
    expect(isValidTileUrl('javascript:alert(1)//{z}{x}{y}')).toBe(false)
  })

  it('accepts an https geocoder base URL without a query', () => {
    expect(isValidGeocodingUrl('https://nominatim.example.com')).toBe(true)
    expect(isValidGeocodingUrl('https://nominatim.example.com/?q=1')).toBe(false)
    expect(isValidGeocodingUrl('http://nominatim.example.com')).toBe(false)
  })
})

describe('resolveMapConfig', () => {
  it('defaults to OpenStreetMap', () => {
    expect(resolveMapConfig(settings())).toEqual({
      provider: 'openstreetmap',
      tileUrl: OSM_TILE_URL,
      attribution: OSM_ATTRIBUTION,
      geocodingUrl: OSM_GEOCODING_URL,
    })
  })

  it('uses a custom tile server, with place names only when a geocoder is set', () => {
    const tileUrl = 'https://tiles.example.com/{z}/{x}/{y}.png'
    expect(resolveMapConfig(settings({ mapProvider: 'custom', mapTileUrl: tileUrl, mapAttribution: '© Us' }))).toEqual({
      provider: 'custom',
      tileUrl,
      attribution: '© Us',
      geocodingUrl: null,
    })
    expect(
      resolveMapConfig(
        settings({ mapProvider: 'custom', mapTileUrl: tileUrl, mapGeocodingUrl: 'https://geo.example.com/' })
      ).geocodingUrl
    ).toBe('https://geo.example.com')
  })

  it('fails closed: custom without a valid tile URL shows no map instead of OpenStreetMap', () => {
    expect(resolveMapConfig(settings({ mapProvider: 'custom' }))).toEqual({
      provider: 'off',
      tileUrl: null,
      attribution: null,
      geocodingUrl: null,
    })
    expect(resolveMapConfig(settings({ mapProvider: 'off' })).provider).toBe('off')
  })
})

describe('map config API', () => {
  let app: FastifyInstance
  let admin: Awaited<ReturnType<typeof createUser>>
  let member: Awaited<ReturnType<typeof createUser>>

  beforeAll(async () => {
    app = await buildTestApp()
    admin = await createUser({ email: 'maps-admin@example.com', isAdmin: true })
    member = await createUser({ email: 'maps-member@example.com' })
  })

  afterEach(async () => {
    await prisma.setting.deleteMany({ where: { key: { in: MAP_KEYS } } })
    invalidateSettingsCache()
  })

  afterAll(async () => {
    await app.close()
  })

  const patch = (payload: Record<string, unknown>) =>
    app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: authHeader(admin), payload })
  const config = () => app.inject({ method: 'GET', url: '/api/maps/config', headers: authHeader(member) })

  it('requires a signed-in user, since a custom tile URL may carry an API key', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/maps/config' })
    expect(res.statusCode).toBe(401)
  })

  it('serves OpenStreetMap by default and is listed as a server feature', async () => {
    const res = await config()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ provider: 'openstreetmap', tileUrl: OSM_TILE_URL })
    const info = await app.inject({ method: 'GET', url: '/api/auth/server-info' })
    expect(info.json().features).toContain('mapSettings')
    expect(info.json()).not.toHaveProperty('maps')
  })

  it('lets an admin switch members to a custom tile server or turn maps off', async () => {
    const tileUrl = 'https://tiles.example.com/{z}/{x}/{y}.png?key=secret'
    expect(
      (await patch({ mapProvider: 'custom', mapTileUrl: tileUrl, mapAttribution: '© Example Maps' })).statusCode
    ).toBe(200)
    expect((await config()).json()).toEqual({
      provider: 'custom',
      tileUrl,
      attribution: '© Example Maps',
      geocodingUrl: null,
    })

    expect((await patch({ mapProvider: 'off' })).statusCode).toBe(200)
    expect((await config()).json()).toEqual({ provider: 'off', tileUrl: null, attribution: null, geocodingUrl: null })
  })

  it('rejects invalid map URLs and providers', async () => {
    expect((await patch({ mapTileUrl: 'http://tiles.example.com/{z}/{x}/{y}.png' })).statusCode).toBe(400)
    expect((await patch({ mapGeocodingUrl: 'https://geo.example.com/?x=1' })).statusCode).toBe(400)
    expect((await patch({ mapProvider: 'google' })).statusCode).toBe(400)
  })

  it('keeps members from changing the map settings', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: authHeader(member),
      payload: { mapProvider: 'off' },
    })
    expect(res.statusCode).toBe(403)
  })
})
