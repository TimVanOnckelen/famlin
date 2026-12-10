import { describe, it, expect, afterEach, vi } from 'vitest'
import {
  downloadAsset,
  fetchLatestRelease,
  isGithubContentUrl,
  OWNER_RE,
  REPO_RE,
  ThemeCatalogError,
} from '../src/services/themeCatalogs/github.js'
import { buildTheme, installGithubMock } from './themeCatalogFixtures.js'

// The GitHub client in isolation (no database): where requests go, where the
// token goes, and the size and redirect limits.

afterEach(() => vi.unstubAllGlobals())

const TOKEN = 'ghp_secrettoken1234567890'
const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (err) {
    return (err as ThemeCatalogError).code
  }
  return 'resolved'
}

describe('names', () => {
  it('accepts GitHub names and rejects anything that could alter the path', () => {
    expect(OWNER_RE.test('acme-co')).toBe(true)
    expect(REPO_RE.test('famlin.themes_v2')).toBe(true)
    for (const bad of ['', 'a/b', '..', 'a b', 'a?x=1', 'a#b', '-lead', 'a'.repeat(40)]) {
      expect(OWNER_RE.test(bad), bad).toBe(false)
    }
    for (const bad of ['', '.', '..', 'a/b', 'a b', 'a?x', 'a%2f', 'a'.repeat(101)]) {
      expect(REPO_RE.test(bad), bad).toBe(false)
    }
  })

  it('never fetches for an unsafe owner or repo', async () => {
    const gh = installGithubMock({})
    expect(await code(fetchLatestRelease('a/../b', 'repo', null))).toBe('catalogNotFound')
    expect(await code(fetchLatestRelease('acme', '../../x', null))).toBe('catalogNotFound')
    expect(gh.calls).toEqual([])
  })
})

describe('isGithubContentUrl', () => {
  it('allows only https *.githubusercontent.com', () => {
    expect(isGithubContentUrl('https://objects.githubusercontent.com/x?sig=1')).toBe(true)
    expect(isGithubContentUrl('https://release-assets.githubusercontent.com/x')).toBe(true)
    for (const bad of [
      'http://objects.githubusercontent.com/x',
      'https://githubusercontent.com/x',
      'https://evil.example/x',
      'https://objects.githubusercontent.com.evil.example/x',
      'https://evilgithubusercontent.com/x',
      'https://u:p@objects.githubusercontent.com/x',
      'https://objects.githubusercontent.com:8443/x',
      'https://api.github.com/x',
      'not a url',
    ]) {
      expect(isGithubContentUrl(bad), bad).toBe(false)
    }
  })
})

describe('release and asset downloads', () => {
  const repo = () => ({ tag: 'v1.0.0', token: TOKEN, themes: [buildTheme('sunset', '1.0.0')] })

  it('sends the token to api.github.com only, never on the redirect', async () => {
    const gh = installGithubMock({ 'acme/themes': repo() })
    const release = await fetchLatestRelease('acme', 'themes', TOKEN)
    expect(release.tag).toBe('v1.0.0')
    const catalog = release.assets.find((a) => a.name === 'catalog.json')!
    const bytes = await downloadAsset('acme', 'themes', catalog, TOKEN, 1024 * 1024)
    expect(JSON.parse(bytes.toString()).schemaVersion).toBe(1)

    const hosts = gh.calls.map((c) => new URL(c.url).hostname)
    expect(hosts).toEqual(['api.github.com', 'api.github.com', 'objects.githubusercontent.com'])
    expect(gh.calls[0].authorization).toBe(`Bearer ${TOKEN}`)
    expect(gh.calls[1].authorization).toBe(`Bearer ${TOKEN}`)
    expect(gh.calls[2].authorization).toBeUndefined()
    // Only the vetted download host was contacted besides the API.
    expect(gh.unexpected).toEqual([])
  })

  it('maps a missing token on a private repo and bad status codes to coded errors', async () => {
    installGithubMock({ 'acme/themes': repo() })
    expect(await code(fetchLatestRelease('acme', 'themes', null))).toBe('catalogNotFound')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 401 }))
    )
    expect(await code(fetchLatestRelease('acme', 'themes', 'x'.repeat(10)))).toBe('catalogUnauthorized')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 500 }))
    )
    expect(await code(fetchLatestRelease('acme', 'themes', null))).toBe('catalogNetwork')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('boom')))
    )
    expect(await code(fetchLatestRelease('acme', 'themes', null))).toBe('catalogNetwork')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('not json', { status: 200 }))
    )
    expect(await code(fetchLatestRelease('acme', 'themes', null))).toBe('catalogInvalid')
  })

  it('refuses a redirect to a host that is not GitHub, without contacting it', async () => {
    const r = repo()
    const gh = installGithubMock({ 'acme/themes': { ...r, redirectTo: 'https://evil.example/steal' } })
    const release = await fetchLatestRelease('acme', 'themes', TOKEN)
    const asset = release.assets[0]
    expect(await code(downloadAsset('acme', 'themes', asset, TOKEN, 1024 * 1024))).toBe('catalogInvalid')
    expect(gh.calls.map((c) => new URL(c.url).hostname)).not.toContain('evil.example')
  })

  it('refuses plain http redirects and a second redirect hop', async () => {
    installGithubMock({ 'acme/themes': { ...repo(), redirectTo: 'http://objects.githubusercontent.com/x' } })
    const release = await fetchLatestRelease('acme', 'themes', TOKEN)
    expect(await code(downloadAsset('acme', 'themes', release.assets[0], TOKEN, 1024))).toBe('catalogInvalid')

    const fetchMock = vi.fn(async (input: string | URL) => {
      const url = new URL(String(input))
      if (url.hostname === 'api.github.com')
        return new Response(null, { status: 302, headers: { location: 'https://objects.githubusercontent.com/a' } })
      return new Response(null, { status: 302, headers: { location: 'https://objects.githubusercontent.com/b' } })
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await code(downloadAsset('acme', 'themes', { id: 1, name: 'x', size: 1 }, TOKEN, 1024))).toBe(
      'catalogNetwork'
    )
    // The follow-up request does not follow redirects itself.
    expect((fetchMock.mock.calls[1][1] as RequestInit).redirect).toBe('error')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('enforces the size limit from metadata, content-length and the stream', async () => {
    const big = Buffer.alloc(2048, 1)
    const base = repo()
    installGithubMock({
      'acme/themes': { ...base, override: new Map([['big.bin', big]]), declaredSize: { 'big.bin': 10 } },
    })
    const release = await fetchLatestRelease('acme', 'themes', TOKEN)
    const asset = release.assets.find((a) => a.name === 'big.bin')!
    // Metadata claims 10 bytes, the body is 2048: caught while streaming.
    expect(asset.size).toBe(10)
    expect(await code(downloadAsset('acme', 'themes', asset, TOKEN, 1024))).toBe('themeTooLarge')
    // Metadata that already exceeds the limit never starts a download.
    const calls = vi.mocked(fetch).mock.calls.length
    expect(await code(downloadAsset('acme', 'themes', { ...asset, size: 5000 }, TOKEN, 1024))).toBe('themeTooLarge')
    expect(vi.mocked(fetch).mock.calls.length).toBe(calls)
  })
})
