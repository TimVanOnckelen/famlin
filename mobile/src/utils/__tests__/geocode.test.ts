import { nominatimUserAgent, reverseGeocode } from '@/utils/geocode'

jest.mock('expo-constants', () => ({ __esModule: true, default: { expoConfig: { version: '9.8.7' } } }))

describe('reverseGeocode', () => {
  const realFetch = globalThis.fetch
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  it('identifies the app to Nominatim with its version and a contact URL', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, json: async () => ({ display_name: 'Korenmarkt, Gent' }) })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    await expect(reverseGeocode(51.05, 3.72)).resolves.toBe('Korenmarkt, Gent')
    expect(nominatimUserAgent()).toBe('Famlin/9.8.7 (+https://famlin.app)')
    expect(fetchMock.mock.calls[0][1].headers['User-Agent']).toBe('Famlin/9.8.7 (+https://famlin.app)')
  })

  it("uses the server's own Nominatim, or none at all", async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ display_name: 'Thuis' }) })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    await expect(reverseGeocode(51.05, 3.72, 'https://geo.example.com/')).resolves.toBe('Thuis')
    expect(fetchMock.mock.calls[0][0]).toBe('https://geo.example.com/reverse?format=jsonv2&lat=51.05&lon=3.72&zoom=16')
    await expect(reverseGeocode(51.05, 3.72, null)).resolves.toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('sends coordinates in the geocoder coordinate system', async () => {
    // Beijing (WGS-84). GCJ-02 / BD-09 are the geocoder's systems; the app's
    // stored coordinates stay WGS-84.
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ display_name: 'Beijing' }) })
    globalThis.fetch = fetchMock as unknown as typeof fetch

    await reverseGeocode(39.9093, 116.3974, 'https://geo.example.com', 'gcj02')
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://geo.example.com/reverse?format=jsonv2&lat=39.91070350316721&lon=116.403643629258&zoom=16'
    )

    await reverseGeocode(39.9093, 116.3974, 'https://geo.example.com', 'bd09')
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://geo.example.com/reverse?format=jsonv2&lat=39.91704293004639&lon=116.4100160125939&zoom=16'
    )

    await reverseGeocode(39.9093, 116.3974, 'https://geo.example.com', 'wgs84')
    expect(fetchMock.mock.calls[2][0]).toBe(
      'https://geo.example.com/reverse?format=jsonv2&lat=39.9093&lon=116.3974&zoom=16'
    )
  })

  it('leaves points outside the offset region unchanged and ignores unknown coordinate systems', async () => {
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, json: async () => ({ display_name: 'Brussels' }) })
    globalThis.fetch = fetchMock as unknown as typeof fetch
    await reverseGeocode(50.8503, 4.3517, 'https://geo.example.com', 'gcj02')
    expect(fetchMock.mock.calls[0][0]).toBe(
      'https://geo.example.com/reverse?format=jsonv2&lat=50.8503&lon=4.3517&zoom=16'
    )
    await reverseGeocode(39.9093, 116.3974, 'https://geo.example.com', 'future-system')
    expect(fetchMock.mock.calls[1][0]).toBe(
      'https://geo.example.com/reverse?format=jsonv2&lat=39.9093&lon=116.3974&zoom=16'
    )
  })

  it('returns null instead of throwing when Nominatim fails', async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch
    await expect(reverseGeocode(51.05, 3.72)).resolves.toBeNull()
  })
})
