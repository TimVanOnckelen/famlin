import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { vi } from 'vitest'

// A fake GitHub for theme-catalog tests: the release API, the asset API and
// the redirect to the storage host. fetch is stubbed, so nothing touches the
// network, and every request is recorded (to assert where a token went).

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const social = JSON.parse(
  fs.readFileSync(path.join(root, 'packages/design-tokens/tests/fixtures/themes/social.json'), 'utf8')
)

export const sha = (data: Buffer | string) => crypto.createHash('sha256').update(data).digest('hex')
export const FONT_BYTES = Buffer.concat([Buffer.from('wOF2'), Buffer.from('fake-font-data')])

// A theme package is mutated freely by tests to break one rule at a time.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type PackageJson = any

export interface BuiltTheme {
  entry: Record<string, unknown>
  assets: Map<string, Buffer>
}

export function buildTheme(
  id: string,
  version: string,
  opts: { fonts?: boolean; mutate?: (pkg: PackageJson) => void; entry?: Record<string, unknown> } = {}
): BuiltTheme {
  const pkg = structuredClone(social)
  pkg.id = id
  if (opts.fonts) {
    pkg.fonts = [{ family: 'Sun Set', weight: 400, style: 'normal', asset: `${id}-Regular.woff2`, license: 'OFL-1.1' }]
  }
  opts.mutate?.(pkg)
  const assets = new Map<string, Buffer>()
  const pkgName = `${id}-${version}.json`
  const pkgBytes = Buffer.from(JSON.stringify(pkg))
  assets.set(pkgName, pkgBytes)
  const fonts = opts.fonts ? [{ asset: `${id}-Regular.woff2`, sha256: sha(FONT_BYTES) }] : undefined
  if (opts.fonts) assets.set(`${id}-Regular.woff2`, FONT_BYTES)
  const entry = {
    id,
    version,
    name: { en: `Theme ${id}`, nl: `Thema ${id}` },
    description: { en: 'Warm evening colours.' },
    tags: ['modern'],
    style: 'social',
    hasDark: false,
    package: { asset: pkgName, sha256: sha(pkgBytes) },
    ...(fonts ? { fonts } : {}),
    ...opts.entry,
  }
  return { entry, assets }
}

export interface FakeRepo {
  tag: string
  // Private repos answer 404 without the token, like GitHub.
  token?: string
  themes: BuiltTheme[]
  // Overrides for tests: the size the release metadata claims per asset, and
  // where the asset API redirects to.
  declaredSize?: Record<string, number>
  redirectTo?: string
  // Extra/overriding asset bytes by name (served instead of the built ones).
  override?: Map<string, Buffer>
}

export interface Call {
  url: string
  authorization: string | undefined
}

export function installGithubMock(repos: Record<string, FakeRepo>) {
  const calls: Call[] = []
  const unexpected: string[] = []
  const bytesOf = (repo: FakeRepo, name: string): Buffer | undefined => {
    if (repo.override?.has(name)) return repo.override.get(name)
    if (name === 'catalog.json') {
      return Buffer.from(JSON.stringify({ schemaVersion: 1, themes: repo.themes.map((t) => t.entry) }))
    }
    for (const t of repo.themes) if (t.assets.has(name)) return t.assets.get(name)
    return undefined
  }
  const assetNames = (repo: FakeRepo) => [
    'catalog.json',
    ...new Set([...repo.themes.flatMap((t) => [...t.assets.keys()]), ...(repo.override?.keys() ?? [])]),
  ]
  const idOf = (key: string, name: string) => 1000 + assetNames(repos[key]).indexOf(name)

  const fake = async (input: string | URL, init?: RequestInit): Promise<Response> => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers)
    calls.push({ url: url.toString(), authorization: headers.get('authorization') ?? undefined })
    if (url.hostname === 'api.github.com') {
      const release = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/releases\/latest$/)
      const asset = url.pathname.match(/^\/repos\/([^/]+)\/([^/]+)\/releases\/assets\/(\d+)$/)
      const m = release ?? asset
      const key = m ? `${m[1]}/${m[2]}` : ''
      const repo = repos[key]
      if (!repo) return new Response('{}', { status: 404 })
      if (repo.token && headers.get('authorization') !== `Bearer ${repo.token}`) {
        return new Response('{}', { status: 404 })
      }
      if (release) {
        return Response.json({
          tag_name: repo.tag,
          assets: assetNames(repo).map((name) => ({
            id: idOf(key, name),
            name,
            size: repo.declaredSize?.[name] ?? bytesOf(repo, name)!.length,
          })),
        })
      }
      const name = assetNames(repo).find((n) => idOf(key, n) === Number(asset![3]))
      if (!name) return new Response('{}', { status: 404 })
      return new Response(null, {
        status: 302,
        headers: { location: repo.redirectTo ?? `https://objects.githubusercontent.com/dl/${key}/${name}` },
      })
    }
    if (url.hostname.endsWith('.githubusercontent.com')) {
      const [, , owner, repoName, name] = url.pathname.split('/')
      const repo = repos[`${owner}/${repoName}`]
      const bytes = repo && bytesOf(repo, decodeURIComponent(name))
      return bytes ? new Response(new Uint8Array(bytes)) : new Response('', { status: 404 })
    }
    unexpected.push(url.toString())
    throw new Error(`unexpected fetch to ${url}`)
  }
  vi.stubGlobal('fetch', vi.fn(fake))
  return { calls, unexpected, repos }
}
