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

  it('returns null instead of throwing when Nominatim fails', async () => {
    globalThis.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch
    await expect(reverseGeocode(51.05, 3.72)).resolves.toBeNull()
  })
})
