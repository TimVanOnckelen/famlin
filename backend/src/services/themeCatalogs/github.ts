import crypto from 'crypto'

// The only network client theme catalogs have (issue #542): GitHub's release
// API. Hardened on purpose, since an admin-supplied `owner/repo` and a stored
// token drive it:
//  - every request goes to https://api.github.com; owner/repo are validated
//    against GitHub's name charset, so they can't alter the path;
//  - the token is only ever an `Authorization` header on api.github.com;
//  - an asset download asks the API for the bytes and handles the redirect
//    itself (`redirect: 'manual'`): at most one hop, only to an https
//    `*.githubusercontent.com` host, and the token is NEVER sent there;
//  - 10s timeout per request, hard size caps while reading the body.

export const GITHUB_API = 'https://api.github.com'
const TIMEOUT_MS = 10_000

export const OWNER_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
export const REPO_RE = /^(?!\.{1,2}$)[A-Za-z0-9._-]{1,100}$/
// GitHub token alphabets (classic, fine-grained, installation): nothing a
// header could be split with.
export const TOKEN_RE = /^[A-Za-z0-9_-]{8,255}$/

export type CatalogErrorCode =
  | 'catalogNotFound'
  | 'catalogUnauthorized'
  | 'catalogInvalid'
  | 'catalogNetwork'
  | 'catalogExists'
  | 'themeNotInCatalog'
  | 'themeInvalid'
  | 'themeContrast'
  | 'themeChecksum'
  | 'themeTooLarge'
  | 'themeIdTaken'
  | 'themeNotInstalled'
  | 'themeNoUpdate'

// The code is both the client's `code` and the i18n key (`errors.<code>`).
export class ThemeCatalogError extends Error {
  constructor(public readonly code: CatalogErrorCode) {
    super(code)
  }
}

export interface ReleaseAsset {
  id: number
  name: string
  size: number
}

export interface LatestRelease {
  tag: string
  assets: ReleaseAsset[]
}

function authHeaders(token: string | null): Record<string, string> {
  return {
    'User-Agent': 'famlin-server',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  }
}

async function request(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    throw new ThemeCatalogError('catalogNetwork')
  }
}

function assertSafeRepo(owner: string, repo: string): void {
  if (!OWNER_RE.test(owner) || !REPO_RE.test(repo)) throw new ThemeCatalogError('catalogNotFound')
}

function statusError(status: number): ThemeCatalogError {
  if (status === 404) return new ThemeCatalogError('catalogNotFound')
  if (status === 401 || status === 403) return new ThemeCatalogError('catalogUnauthorized')
  return new ThemeCatalogError('catalogNetwork')
}

// GET /repos/{owner}/{repo}/releases/latest
export async function fetchLatestRelease(owner: string, repo: string, token: string | null): Promise<LatestRelease> {
  assertSafeRepo(owner, repo)
  const response = await request(`${GITHUB_API}/repos/${owner}/${repo}/releases/latest`, {
    headers: { Accept: 'application/vnd.github+json', ...authHeaders(token) },
    redirect: 'error',
  })
  if (!response.ok) throw statusError(response.status)
  let json: unknown
  try {
    json = await response.json()
  } catch {
    throw new ThemeCatalogError('catalogInvalid')
  }
  const release = json as { tag_name?: unknown; assets?: unknown }
  if (typeof release?.tag_name !== 'string' || !Array.isArray(release.assets)) {
    throw new ThemeCatalogError('catalogInvalid')
  }
  const assets: ReleaseAsset[] = []
  for (const raw of release.assets) {
    const a = raw as { id?: unknown; name?: unknown; size?: unknown }
    if (Number.isSafeInteger(a?.id) && typeof a.name === 'string' && typeof a.size === 'number') {
      assets.push({ id: a.id as number, name: a.name, size: a.size })
    }
  }
  return { tag: release.tag_name.slice(0, 100), assets }
}

// A redirect target is acceptable only on GitHub's own content hosts.
export function isGithubContentUrl(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    url.port === '' &&
    !url.username &&
    !url.password &&
    url.hostname.endsWith('.githubusercontent.com') &&
    url.hostname.length > '.githubusercontent.com'.length
  )
}

async function readLimited(response: Response, maxBytes: number): Promise<Buffer> {
  const declared = Number(response.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => {})
    throw new ThemeCatalogError('themeTooLarge')
  }
  if (!response.body) return Buffer.alloc(0)
  const chunks: Buffer[] = []
  let total = 0
  try {
    for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
      total += chunk.byteLength
      if (total > maxBytes) {
        await response.body.cancel().catch(() => {})
        throw new ThemeCatalogError('themeTooLarge')
      }
      chunks.push(Buffer.from(chunk))
    }
  } catch (err) {
    if (err instanceof ThemeCatalogError) throw err
    throw new ThemeCatalogError('catalogNetwork')
  }
  return Buffer.concat(chunks)
}

// Downloads one release asset by id. The token authorizes the API request
// only; the redirect to the storage host (already signed) gets no headers
// of ours.
export async function downloadAsset(
  owner: string,
  repo: string,
  asset: ReleaseAsset,
  token: string | null,
  maxBytes: number
): Promise<Buffer> {
  assertSafeRepo(owner, repo)
  if (asset.size > maxBytes) throw new ThemeCatalogError('themeTooLarge')
  const first = await request(`${GITHUB_API}/repos/${owner}/${repo}/releases/assets/${asset.id}`, {
    headers: { Accept: 'application/octet-stream', ...authHeaders(token) },
    redirect: 'manual',
  })
  let response = first
  if (first.status >= 300 && first.status < 400) {
    const location = first.headers.get('location')
    await first.body?.cancel().catch(() => {})
    if (!location || !isGithubContentUrl(location)) throw new ThemeCatalogError('catalogInvalid')
    response = await request(location, { headers: { 'User-Agent': 'famlin-server' }, redirect: 'error' })
  }
  if (!response.ok) throw statusError(response.status)
  return readLimited(response, maxBytes)
}

export const sha256Hex = (data: Buffer): string => crypto.createHash('sha256').update(data).digest('hex')
