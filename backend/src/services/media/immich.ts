import type { FastifyReply } from 'fastify'
import { Readable } from 'stream'
import { getImmichSettings } from '../settings.js'
import {
  MediaProviderError,
  type MediaProvider,
  type MediaAssetSummary,
  type MediaAssetVariant,
  type MediaPersonSummary,
  type MediaSmartSearchPage,
  type MediaSmartSearchScope,
} from './types.js'

export interface ImmichCreds {
  serverUrl: string
  apiKey: string
}

// `key: 'mirror'` = the upload mirror's write key (services/media/immichMirror.ts).
export async function requireImmichSettings(key: 'read' | 'mirror' = 'read'): Promise<ImmichCreds> {
  const { serverUrl, apiKey, configured } = await getImmichSettings(key)
  if (!configured) throw new MediaProviderError('immich', 'not_configured')
  return { serverUrl, apiKey }
}

// The one place an Immich request is made: auth header, a network failure
// as `unreachable`, a rejected key as `unauthorized`. Any other status is
// left to the caller.
export async function immichRequest(path: string, creds: ImmichCreds, init?: RequestInit): Promise<Response> {
  let res: Response
  try {
    res = await fetch(`${creds.serverUrl}/api${path}`, {
      ...init,
      headers: {
        // Empty for calls made with a session token instead (SSO connect).
        ...(creds.apiKey ? { 'x-api-key': creds.apiKey } : {}),
        Accept: 'application/json',
        ...(init?.headers as Record<string, string> | undefined),
      },
    })
  } catch {
    throw new MediaProviderError('immich', 'unreachable')
  }
  if (res.status === 401 || res.status === 403) throw new MediaProviderError('immich', 'unauthorized')
  return res
}

export const normalizeImmichUrl = (serverUrl: string) => serverUrl.trim().replace(/\/$/, '')

// `allow404` lets a caller (getAlbumInfo) distinguish "album was deleted on
// the Immich side" from a real failure instead of it collapsing into the
// generic `unreachable` error below.
async function immichFetch(
  path: string,
  creds: ImmichCreds,
  init?: RequestInit & { allow404?: boolean }
): Promise<Response> {
  const res = await immichRequest(path, creds, init)
  if (init?.allow404 && res.status === 404) return res
  if (!res.ok) {
    // The client only ever sees the generic translated message, so keep the
    // real status/body in the server log — it's the only way to tell a
    // validation 400 from an actual outage when debugging.
    const detail = await res.text().catch(() => '')
    console.warn(`Immich request failed: ${init?.method ?? 'GET'} ${path} -> ${res.status} ${detail.slice(0, 300)}`)
    throw new MediaProviderError('immich', 'unreachable')
  }
  return res
}

// Takes explicit credentials (rather than reading saved settings) so the
// admin UI can test a server URL/API key before saving them.
export async function testImmichConnection(
  serverUrl: string,
  apiKey: string
): Promise<{ ok: true } | { ok: false; error: 'unreachable' | 'unauthorized' }> {
  const creds = { serverUrl: normalizeImmichUrl(serverUrl), apiKey: apiKey.trim() }
  try {
    await immichFetch('/server/about', creds)
    return { ok: true }
  } catch (err) {
    return {
      ok: false,
      error: err instanceof MediaProviderError && err.code === 'unauthorized' ? 'unauthorized' : 'unreachable',
    }
  }
}

const IMMICH_ALBUM_ID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

// Immich's GET /albums/:id doesn't return the album's assets
// (AlbumResponseDto has no `assets` field) — the documented way to list them
// is a metadata search scoped to the album via POST /search/metadata. `size`
// is capped at Immich's own max page size, so searchAlbumAssets() below
// follows `nextPage` until the album is read completely.
interface ImmichSearchAssetItem {
  id: string
  type: string
  width: number | null
  height: number | null
  // The Asset DB row's own creation timestamp (roughly "when Immich ingested
  // this file") — not present on every Immich server version's
  // AssetResponseDto, hence optional.
  createdAt?: string
  // EXIF/file capture timestamp — always present, used as the addedAt
  // fallback when `createdAt` isn't returned (see listAlbumAssets below).
  fileCreatedAt?: string
  // Only populated when the search request sets `withPeople: true` (see
  // getAlbumAssetPeople below) — omitted from the type by default so the
  // plain listAlbumAssets()/isAssetInAlbum() searches don't imply it's there.
  people?: Array<{ id: string; name?: string }>
}

// An album is read page by page until Immich reports no next page. Stopping
// at the first page (as this used to) silently cut every album off at 1000
// assets: the rest vanished from the Photos tab and the picker, and a post
// embedding one of them 404'd, because isAssetInAlbum() reads this same list.
// The cap only bounds a misbehaving server; it is far above any real album.
const ALBUM_ASSETS_PAGE_SIZE = 1000
const ALBUM_ASSETS_MAX_PAGES = 200

async function searchAlbumAssets(immichAlbumId: string, creds?: ImmichCreds) {
  creds ??= await requireImmichSettings()
  const all: ImmichSearchAssetItem[] = []
  let page: string | undefined
  for (let i = 0; i < ALBUM_ASSETS_MAX_PAGES; i++) {
    // Immich returns `nextPage` as a string but 400s if it's sent back as one.
    const body: Record<string, unknown> = { albumIds: [immichAlbumId], size: ALBUM_ASSETS_PAGE_SIZE }
    if (page) body.page = Number(page)
    const res = await immichFetch('/search/metadata', creds, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json()) as { assets: { items: ImmichSearchAssetItem[]; nextPage?: string | null } }
    const items = data.assets?.items ?? []
    all.push(...items)
    page = data.assets?.nextPage ?? undefined
    if (!page || items.length === 0) break
  }
  return all
}

// `videoIds` rides along on the same search result so streamAsset()/
// readAsset() can tell a video from a photo without an extra Immich call —
// see isVideoAsset() below.
type AlbumAssetIds = { ids: Set<string>; videoIds: Set<string>; expiresAt: number }
const albumAssetIdsCache = new Map<string, AlbumAssetIds>()
const albumAssetIdsLoading = new Map<string, Promise<AlbumAssetIds>>()
const ALBUM_ASSETS_CACHE_TTL_MS = 60 * 1000

function loadAlbumAssetIds(externalAlbumId: string): Promise<AlbumAssetIds> {
  // One crawl per album at a time: a gallery asks for a hundred thumbnails
  // at once, and each of those requests used to start its own.
  let loading = albumAssetIdsLoading.get(externalAlbumId)
  if (!loading) {
    loading = searchAlbumAssets(externalAlbumId)
      .then((items) => {
        const entry = {
          ids: new Set(items.map((a) => a.id)),
          videoIds: new Set(items.filter((a) => a.type === 'VIDEO').map((a) => a.id)),
          expiresAt: Date.now() + ALBUM_ASSETS_CACHE_TTL_MS,
        }
        albumAssetIdsCache.set(externalAlbumId, entry)
        return entry
      })
      .finally(() => albumAssetIdsLoading.delete(externalAlbumId))
    albumAssetIdsLoading.set(externalAlbumId, loading)
  }
  return loading
}

async function getAlbumAssetIds(externalAlbumId: string, assetId?: string) {
  const cached = albumAssetIdsCache.get(externalAlbumId)
  if (!cached) return loadAlbumAssetIds(externalAlbumId)
  if (cached.expiresAt > Date.now()) return cached
  // Expired. An asset the old list already contains is answered from it
  // while one refresh runs in the background (assets rarely leave an album,
  // and a removed one stops being served at most one more request later).
  // Anything else, such as an asset added since, waits for the fresh list.
  if (assetId && cached.ids.has(assetId)) {
    loadAlbumAssetIds(externalAlbumId).catch(() => {})
    return cached
  }
  return loadAlbumAssetIds(externalAlbumId)
}

// Normally a cache hit: the proxy routes and copyAsset.ts both call
// isAssetInAlbum() right before streaming. A failed lookup just means "serve
// the original file", which is what every asset got before issue #419.
async function isVideoAsset(externalAlbumId: string, assetId: string): Promise<boolean> {
  try {
    return (await getAlbumAssetIds(externalAlbumId, assetId)).videoIds.has(assetId)
  } catch {
    return false
  }
}

// Immich's GET /people is expected to return { people: PersonResponseDto[],
// total, hidden } on current server versions — handled defensively in case
// an older/newer server ever returns a bare array instead.
function extractPeopleList(data: unknown): Array<{ id: string; name?: string }> {
  if (Array.isArray(data)) return data
  if (data && typeof data === 'object' && Array.isArray((data as { people?: unknown }).people)) {
    return (data as { people: Array<{ id: string; name?: string }> }).people
  }
  return []
}

const MAX_PEOPLE = 100
const MAX_THUMBNAIL_BYTES = 50 * 1024

export async function fetchPersonThumbnailDataUri(personId: string, creds: ImmichCreds): Promise<string | null> {
  try {
    const res = await immichFetch(`/people/${personId}/thumbnail`, creds, {
      headers: { Accept: '*/*' },
      allow404: true,
    })
    if (res.status === 404 || !res.body) return null
    const contentType = res.headers.get('content-type') || 'image/jpeg'
    const buffer = Buffer.from(await res.arrayBuffer())
    if (buffer.length === 0 || buffer.length > MAX_THUMBNAIL_BYTES) return null
    return `data:${contentType};base64,${buffer.toString('base64')}`
  } catch {
    // Any failure (network, non-2xx, oversized body) — the person is still
    // usable for mapping, just without a preview image.
    return null
  }
}

// Caps how many /search/metadata pages getPersonAssetIds() will walk, so a
// person with a huge library can't turn one request into an unbounded crawl.
const PERSON_ASSET_ID_CAP = 5000
const PERSON_ASSET_MAX_PAGES = 20

export interface ImmichPersonRef {
  id: string
  name: string
}

// getAlbumAssetPeople's per-album result, cached the same way
// albumAssetIdsCache above caches isAssetInAlbum — a feed/admin page that
// touches the same album repeatedly (many posts, many people) shouldn't
// re-crawl Immich per request. 10 minutes (not the 60s of the isAssetInAlbum
// cache) because this is a much heavier crawl (bulk search + a possible
// per-asset fallback pass) and staleness here only means a newly-tagged
// person takes a few minutes to show up, not a security question.
const ALBUM_PEOPLE_CACHE_TTL_MS = 10 * 60 * 1000
const albumAssetPeopleCache = new Map<string, { data: Map<string, ImmichPersonRef[]>; expiresAt: number }>()

// Safety caps mirroring PERSON_ASSET_MAX_PAGES/PERSON_ASSET_ID_CAP above, plus
// a cap + concurrency limit on the individual-asset fallback pass so a large,
// mostly-other-owned shared album can't turn one request into hundreds of
// serial Immich round-trips.
const ALBUM_PEOPLE_MAX_PAGES = 20
const ALBUM_PEOPLE_FALLBACK_MAX_ASSETS = 500
const ALBUM_PEOPLE_FALLBACK_CONCURRENCY = 5

// Bulk pass: POST /search/metadata scoped to the album with withPeople:true,
// paginated like getPersonAssetIds(). This is the fast path and covers most
// assets, but Immich's search may still scope results to the API key owner's
// own library even with albumIds set — see fetchAlbumAssetPeople's
// coverage check below for the cross-owner fallback.
async function fetchAlbumAssetPeopleBulk(
  externalAlbumId: string,
  creds: ImmichCreds
): Promise<Map<string, ImmichPersonRef[]>> {
  const result = new Map<string, ImmichPersonRef[]>()
  let page: string | undefined

  for (let i = 0; i < ALBUM_PEOPLE_MAX_PAGES; i++) {
    // Same string->number `page` coercion pitfall as getPersonAssetIds:
    // Immich returns `nextPage` as a string but 400s if it's sent back as one.
    const body: Record<string, unknown> = { albumIds: [externalAlbumId], withPeople: true, size: 1000 }
    if (page) body.page = Number(page)

    const res = await immichFetch('/search/metadata', creds, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const data = (await res.json()) as { assets: { items: ImmichSearchAssetItem[]; nextPage?: string | null } }
    const items = data.assets?.items ?? []
    for (const item of items) {
      result.set(
        item.id,
        (item.people ?? []).map((p) => ({ id: p.id, name: p.name || '' }))
      )
    }

    page = data.assets?.nextPage ?? undefined
    if (!page || items.length === 0) break
  }

  return result
}

// Fallback pass: fetches each asset individually via GET /assets/:id (whose
// AssetResponseDto includes `people` regardless of the asset's owner) for
// whichever album assets the bulk search didn't return at all. Individual
// failures are tolerated — one inaccessible/deleted asset shouldn't blank out
// the rest of the album's people — and only warned once per album, not once
// per asset, so a systemically-failing album doesn't spam the log.
async function fetchAlbumAssetPeopleFallback(
  externalAlbumId: string,
  assetIds: string[],
  creds: ImmichCreds
): Promise<Map<string, ImmichPersonRef[]>> {
  const result = new Map<string, ImmichPersonRef[]>()
  const capped = assetIds.slice(0, ALBUM_PEOPLE_FALLBACK_MAX_ASSETS)
  let warned = false

  for (let i = 0; i < capped.length; i += ALBUM_PEOPLE_FALLBACK_CONCURRENCY) {
    const chunk = capped.slice(i, i + ALBUM_PEOPLE_FALLBACK_CONCURRENCY)
    await Promise.all(
      chunk.map(async (assetId) => {
        try {
          const res = await immichFetch(`/assets/${assetId}`, creds, { allow404: true })
          if (res.status === 404) return
          const data = (await res.json()) as { people?: Array<{ id: string; name?: string }> }
          result.set(
            assetId,
            (data.people ?? []).map((p) => ({ id: p.id, name: p.name || '' }))
          )
        } catch (err) {
          if (!warned) {
            console.warn(`immich: getAlbumAssetPeople fallback failed for album ${externalAlbumId}:`, err)
            warned = true
          }
        }
      })
    )
  }

  return result
}

// Uncached, with explicit credentials: the provider passes the read key,
// the upload mirror's face lookup (services/media/mirrorPeople.ts) passes
// the mirror key — the account that owns the mirrored assets.
export async function fetchAlbumAssetPeople(
  externalAlbumId: string,
  creds: ImmichCreds
): Promise<Map<string, ImmichPersonRef[]>> {
  const bulk = await fetchAlbumAssetPeopleBulk(externalAlbumId, creds)

  // Coverage check: compare against the album's actual asset list (the same
  // /search/metadata call listAlbumAssets() makes, minus withPeople) — any
  // asset genuinely missing from the bulk result (not just "returned with no
  // people") is assumed to belong to another Immich user and out of scope for
  // the album-search endpoint, so it gets fetched individually instead.
  const albumAssets = await searchAlbumAssets(externalAlbumId, creds)
  const missingIds = albumAssets.map((a) => a.id).filter((id) => !bulk.has(id))

  if (missingIds.length > 0) {
    const fallback = await fetchAlbumAssetPeopleFallback(externalAlbumId, missingIds, creds)
    for (const [assetId, people] of fallback) bulk.set(assetId, people)
  }

  return bulk
}

// Shared by streamAsset() and readAsset() below — the actual GET against
// Immich for one asset rendition. `rangeHeader` is only ever set by
// streamAsset (native video players need 206/Content-Range, see its own
// comment); readAsset always fetches the whole body since it's writing a
// complete file to disk, not serving a player incrementally.
//
// A video's `original` is served from Immich's playback endpoint (issue
// #419): the H.264/AAC mp4 Immich already transcoded for its own web viewer,
// which every browser and phone can decode, instead of e.g. a 4K HEVC .mov
// straight off an iPhone. Immich itself serves the source file there when it
// made no transcode. If the endpoint fails anyway (an Immich without it, an
// API key lacking `asset.view`), fall back to the original file.
async function fetchAssetFromImmich(
  externalAlbumId: string,
  assetId: string,
  variant: MediaAssetVariant,
  rangeHeader?: string
): Promise<Response> {
  const creds = await requireImmichSettings()
  // Override the default JSON Accept header — this response is binary image
  // data, not a JSON payload.
  const headers: Record<string, string> = { Accept: '*/*' }
  if (rangeHeader) headers.Range = rangeHeader

  if (variant === 'original' && (await isVideoAsset(externalAlbumId, assetId))) {
    try {
      const res = await immichFetch(`/assets/${assetId}/video/playback`, creds, { headers })
      if (res.body) return res
    } catch {
      // Fall through to the original file below.
    }
  }

  const path = variant === 'original' ? `/assets/${assetId}/original` : `/assets/${assetId}/thumbnail?size=${variant}`
  const res = await immichFetch(path, creds, { headers })
  if (!res.body) throw new MediaProviderError('immich', 'unreachable')
  return res
}

// One Immich search result item as a provider-neutral MediaAssetSummary —
// shared by listAlbumAssets() and smartSearch(), which both read Immich's
// AssetResponseDto off a /search/* response.
function toAssetSummary(a: ImmichSearchAssetItem): MediaAssetSummary {
  return {
    id: a.id,
    type: a.type === 'VIDEO' ? 'VIDEO' : 'IMAGE',
    width: a.width ?? null,
    height: a.height ?? null,
    // thumbnail/preview always come back from Immich as a JPEG still (even
    // for a video) — only the original rendition can be the real video
    // file, which is served as Immich's transcoded mp4 (see
    // fetchAssetFromImmich).
    originalExt: a.type === 'VIDEO' ? 'mp4' : 'jpg',
    // Prefer the Asset row's own `createdAt` (roughly "when Immich ingested
    // this file", i.e. actually added to the source) over `fileCreatedAt`
    // (the EXIF/file capture date) — the new-assets job cares about the
    // former. Not every Immich server version's AssetResponseDto includes
    // `createdAt` on this endpoint, so fall back to `fileCreatedAt` when
    // it's missing; that's still a reasonable proxy since a freshly
    // uploaded photo/video usually has a recent capture date too.
    addedAt: a.createdAt ?? a.fileCreatedAt ?? null,
    // The EXIF/file capture date, always present on Immich's response —
    // what the photo timeline orders by (see MediaAssetSummary.takenAt).
    takenAt: a.fileCreatedAt ?? null,
  }
}

// --- Smart (CLIP) search, issue #421 -------------------------------------
//
// Immich's POST /search/smart changed shape over time, and what Famlin can
// send depends on the server version (GET /server/version, cached):
//  - < 1.135: SmartSearchDto has no `albumIds`, and Immich silently strips
//    unknown properties, so a "scoped" search would really run over the key
//    owner's whole library. Not searched at all ('unsupported').
//  - 1.135 – 3.1: flat `{ query, page, size, albumIds }` ('per-album').
//    `albumIds` means "in ALL listed albums", so one album per request; and
//    this path always restricts results to assets OWNED by the key's user or
//    their partners, so a shared album's photos uploaded by other Immich
//    users are never found. Documented limitation.
//  - >= 3.2: the structured `{ query, size, filter: { albumIds: { any } } }`
//    ('any-album'). A filter confined to albums is access-checked per album
//    and skips the owner restriction, so shared-album assets are found, and
//    every linked album is searched in one request in true relevance order.
//    Mixing it with the deprecated flat fields (`page`, `albumIds`) is a 400.
//    Pagination: 3.2–3.x returns one page only (no cursor); 4.0 added a
//    `cursor` request field answered by `assets.nextCursor`.
// Either way photoSearch.ts post-filters every result through
// isAssetInAlbum() — the album scoping is never the security boundary.

export type ImmichServerVersion = { major: number; minor: number; patch: number }

const SERVER_VERSION_CACHE_TTL_MS = 10 * 60 * 1000
// null = the server has no GET /server/version (older than ~1.107).
const serverVersionCache = new Map<string, { version: ImmichServerVersion | null; expiresAt: number }>()
const serverVersionLoading = new Map<string, Promise<ImmichServerVersion | null>>()

export function __clearImmichServerVersionCacheForTests(): void {
  serverVersionCache.clear()
  serverVersionLoading.clear()
}

async function loadImmichServerVersion(
  creds: ImmichCreds,
  request: typeof immichRequest
): Promise<ImmichServerVersion | null> {
  const res = await request('/server/version', creds)
  if (res.status === 404) return null
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    console.warn(`Immich request failed: GET /server/version -> ${res.status} ${detail.slice(0, 300)}`)
    throw new MediaProviderError('immich', 'unreachable')
  }
  const data = (await res.json().catch(() => null)) as Partial<Record<'major' | 'minor' | 'patch', unknown>> | null
  const [major, minor, patch] = [data?.major, data?.minor, data?.patch]
  if (![major, minor, patch].every((n) => typeof n === 'number' && Number.isInteger(n) && n >= 0)) {
    // Not Immich's ServerVersionResponseDto (a proxy page?) — don't cache.
    console.warn('Immich GET /server/version returned an unexpected body')
    throw new MediaProviderError('immich', 'unreachable')
  }
  return { major: major as number, minor: minor as number, patch: patch as number }
}

// `request` lets a personal key go through its own redirect guard.
export async function getImmichServerVersion(
  creds: ImmichCreds,
  request: typeof immichRequest = immichRequest
): Promise<ImmichServerVersion | null> {
  const cached = serverVersionCache.get(creds.serverUrl)
  if (cached && cached.expiresAt > Date.now()) return cached.version
  // Per key: one key's failure or request rules never apply to another's call.
  const loadingKey = `${creds.serverUrl}\n${creds.apiKey}`
  let loading = serverVersionLoading.get(loadingKey)
  if (!loading) {
    loading = loadImmichServerVersion(creds, request)
      .then((version) => {
        serverVersionCache.set(creds.serverUrl, { version, expiresAt: Date.now() + SERVER_VERSION_CACHE_TTL_MS })
        return version
      })
      .finally(() => serverVersionLoading.delete(loadingKey))
    serverVersionLoading.set(loadingKey, loading)
  }
  return loading
}

const versionAtLeast = (v: ImmichServerVersion, major: number, minor: number) =>
  v.major > major || (v.major === major && v.minor >= minor)

function smartSearchScopeFor(version: ImmichServerVersion | null): MediaSmartSearchScope {
  if (!version) return 'unsupported'
  if (versionAtLeast(version, 3, 2)) return 'any-album'
  if (versionAtLeast(version, 1, 135)) return 'per-album'
  return 'unsupported'
}

async function immichSmartSearchScope(): Promise<MediaSmartSearchScope> {
  return smartSearchScopeFor(await getImmichServerVersion(await requireImmichSettings()))
}

// Immich's BadRequestException text when machine learning / CLIP search is
// switched off (search.service.ts, every version since 1.9x). Matched, never
// forwarded: the client gets errors.immichSmartSearchDisabled.
const SMART_SEARCH_DISABLED_RE = /smart search is not enabled/i

// An opaque Immich 4.x cursor is passed back verbatim; bound its size so a
// misbehaving server can't make us echo arbitrary payloads.
const MAX_IMMICH_CURSOR_LENGTH = 4096

async function immichSmartSearch(
  query: string,
  opts: { albumIds: string[]; cursor: string | null; size: number }
): Promise<MediaSmartSearchPage> {
  const creds = await requireImmichSettings()
  const scope = smartSearchScopeFor(await getImmichServerVersion(creds))
  // Never run an unscoped (whole-library) search.
  if (scope === 'unsupported' || opts.albumIds.length === 0) return { assets: [], next: null }

  let body: Record<string, unknown>
  let legacyPage = 1
  if (scope === 'any-album') {
    // trashedAt: structured search (3.2) only excludes trashed assets when asked.
    body = { query, size: opts.size, filter: { albumIds: { any: opts.albumIds }, trashedAt: { eq: null } } }
    if (opts.cursor) body.cursor = opts.cursor
  } else {
    // The scope can change between the caller's check and this one (version
    // cache expiry after a server downgrade): fail as request_failed so the
    // caller retries album by album instead of answering a 500.
    if (opts.albumIds.length !== 1) throw new MediaProviderError('immich', 'request_failed')
    const parsed = Number(opts.cursor ?? '1')
    legacyPage = Number.isInteger(parsed) && parsed >= 1 ? parsed : 1
    body = { query, page: legacyPage, size: opts.size, albumIds: opts.albumIds }
  }

  const res = await immichRequest('/search/smart', creds, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!res.ok) {
    const detail = await res.text().catch(() => '')
    console.warn(`Immich request failed: POST /search/smart -> ${res.status} ${detail.slice(0, 300)}`)
    if (res.status === 400 && SMART_SEARCH_DISABLED_RE.test(detail)) {
      throw new MediaProviderError('immich', 'smart_search_disabled')
    }
    // Any other 400 is about this request (e.g. a linked album the key can
    // no longer read — >= 3.2 access-checks every album id).
    throw new MediaProviderError('immich', res.status === 400 ? 'request_failed' : 'unreachable')
  }
  const data = (await res.json()) as {
    assets?: { items?: ImmichSearchAssetItem[]; nextPage?: string | null; nextCursor?: string | null }
  }
  const items = data.assets?.items ?? []
  let next: string | null = null
  if (scope === 'any-album') {
    const cursor = data.assets?.nextCursor
    if (typeof cursor === 'string' && cursor.length > 0 && cursor.length <= MAX_IMMICH_CURSOR_LENGTH) next = cursor
  } else {
    const page = Number(data.assets?.nextPage)
    if (Number.isInteger(page) && page > legacyPage) next = String(page)
  }
  return { assets: items.filter((a) => typeof a?.id === 'string').map(toAssetSummary), next }
}

export const immichProvider: MediaProvider = {
  id: 'immich',

  async isConfigured() {
    return (await getImmichSettings()).configured
  },

  isValidAlbumId(externalAlbumId: string) {
    return IMMICH_ALBUM_ID_REGEX.test(externalAlbumId)
  },

  // For the admin's "link an album" picker. Immich's plain GET /albums only
  // returns albums the API key's owner created — shared-with-me albums need
  // the separate ?shared=true call. Merged and deduped by id, since an album
  // shared back to its own owner (or returned by both calls in some Immich
  // versions) would otherwise show up twice.
  async listAlbums() {
    const creds = await requireImmichSettings()
    const [ownedRes, sharedRes] = await Promise.all([
      immichFetch('/albums', creds),
      immichFetch('/albums?shared=true', creds),
    ])
    const [owned, shared] = await Promise.all([
      ownedRes.json() as Promise<Array<{ id: string; albumName: string; assetCount: number }>>,
      sharedRes.json() as Promise<Array<{ id: string; albumName: string; assetCount: number }>>,
    ])
    const byId = new Map<string, { id: string; name: string; assetCount: number }>()
    for (const a of [...owned, ...shared]) {
      byId.set(a.id, { id: a.id, name: a.albumName, assetCount: a.assetCount })
    }
    return [...byId.values()]
  },

  // For the member-facing album list — fetches just one album's metadata
  // instead of listAlbums()'s full-instance catalog, so looking up a group's
  // linked album(s) doesn't scale with the size of the whole Immich library.
  // Returns null (rather than throwing) if the album was deleted on the
  // Immich side after being linked.
  async getAlbumInfo(externalAlbumId: string) {
    const creds = await requireImmichSettings()
    const res = await immichFetch(`/albums/${externalAlbumId}`, creds, { allow404: true })
    if (res.status === 404) return null
    const data = (await res.json()) as { assetCount: number }
    return { assetCount: data.assetCount }
  },

  async listAlbumAssets(externalAlbumId: string) {
    const items = await searchAlbumAssets(externalAlbumId)
    return items.map(toAssetSummary)
  },

  // The asset proxy routes re-check that a requested asset id actually
  // belongs to the linked album, not just that the linkId maps to a group the
  // requester is a member of — otherwise the server-level API key would let
  // any member read any asset on the whole Immich instance, including albums
  // never linked to Famlin, once they learn an asset id from elsewhere (e.g.
  // another group's post). Cached briefly and in-memory, matching the other
  // short-lived single-instance caches in this codebase (getAllSettings,
  // discoveryCache), so an image grid doesn't trigger one Immich search per
  // tile.
  async isAssetInAlbum(externalAlbumId: string, assetId: string) {
    return (await getAlbumAssetIds(externalAlbumId, assetId)).ids.has(assetId)
  },

  // Streams a rendition straight from Immich into the response — mirrors how
  // routes/uploads.ts serves local files, but proxied. `thumbnail` (small,
  // grid-sized) and `preview` (larger — what Immich's own web viewer
  // displays, well short of the original's file size) both hit the same
  // endpoint with a different `size`; `original` is the true source file.
  async streamAsset(
    externalAlbumId: string,
    assetId: string,
    variant: MediaAssetVariant,
    reply: FastifyReply,
    rangeHeader?: string
  ) {
    const res = await fetchAssetFromImmich(externalAlbumId, assetId, variant, rangeHeader)

    // Relay the status (206 for a satisfied Range) and range/caching headers
    // so a partial response stays partial for the player.
    reply.status(res.status)
    reply.header('content-type', res.headers.get('content-type') || 'application/octet-stream')
    for (const name of ['content-range', 'accept-ranges', 'cache-control']) {
      const value = res.headers.get(name)
      if (value) reply.header(name, value)
    }
    // fetch transparently decompresses encoded bodies — only relay a length
    // when it still describes the bytes actually being sent.
    if (!res.headers.get('content-encoding')) {
      const contentLength = res.headers.get('content-length')
      if (contentLength) reply.header('content-length', contentLength)
    }

    return reply.send(Readable.fromWeb(res.body as import('stream/web').ReadableStream))
  },

  // Same bytes as streamAsset(), minus the reply/Range plumbing — see the
  // MediaProvider.readAsset doc comment for why this exists (copyAsset.ts).
  async readAsset(externalAlbumId: string, assetId: string, variant: MediaAssetVariant) {
    const res = await fetchAssetFromImmich(externalAlbumId, assetId, variant)
    return {
      stream: Readable.fromWeb(res.body as import('stream/web').ReadableStream),
      contentType: res.headers.get('content-type') || undefined,
    }
  },

  // Immich-only capability (see the optional methods on MediaProvider) — the
  // local provider has no face-recognition concept. Capped at 100 people:
  // this feeds an admin "map this person to a family member" picker, not a
  // paginated browse UI.
  async listPeople(): Promise<MediaPersonSummary[]> {
    const creds = await requireImmichSettings()
    const res = await immichFetch(`/people?size=${MAX_PEOPLE}`, creds)
    const data = await res.json()
    const people = extractPeopleList(data).slice(0, MAX_PEOPLE)

    return Promise.all(
      people.map(async (p) => ({
        id: p.id,
        name: p.name || '',
        thumbnailDataUri: await fetchPersonThumbnailDataUri(p.id, creds),
      }))
    )
  },

  // Collects every asset id Immich associates with a person, so a route can
  // intersect it with an album's asset ids to filter by person. Paginates via
  // /search/metadata's `nextPage` cursor, capped at PERSON_ASSET_ID_CAP total
  // ids / PERSON_ASSET_MAX_PAGES pages so a person with a huge library can't
  // turn one request into an unbounded crawl.
  async getPersonAssetIds(externalPersonId: string): Promise<Set<string>> {
    const creds = await requireImmichSettings()
    const ids = new Set<string>()
    let page: string | undefined

    for (let i = 0; i < PERSON_ASSET_MAX_PAGES && ids.size < PERSON_ASSET_ID_CAP; i++) {
      // Immich returns `nextPage` as a string ("2") but validates `page` as
      // an integer — sending the string back gets a 400 on any person with
      // more than one page of assets.
      const body: Record<string, unknown> = { personIds: [externalPersonId], size: 1000 }
      if (page) body.page = Number(page)

      const res = await immichFetch('/search/metadata', creds, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await res.json()) as { assets: { items: Array<{ id: string }>; nextPage?: string | null } }
      const items = data.assets?.items ?? []
      for (const item of items) {
        ids.add(item.id)
        if (ids.size >= PERSON_ASSET_ID_CAP) break
      }

      page = data.assets?.nextPage ?? undefined
      if (!page || items.length === 0) break
    }

    return ids
  },

  // Asset-centric, cross-owner alternative to getPersonAssetIds() — see the
  // doc comment on MediaProvider.getAlbumAssetPeople for why this exists.
  // Cached per album (ALBUM_PEOPLE_CACHE_TTL_MS) since a full crawl (bulk
  // search + a possible per-asset fallback pass) is too expensive to repeat
  // per request on a feed page with many posts.
  async getAlbumAssetPeople(externalAlbumId: string): Promise<Map<string, ImmichPersonRef[]>> {
    const cached = albumAssetPeopleCache.get(externalAlbumId)
    if (cached && cached.expiresAt > Date.now()) return cached.data

    const data = await fetchAlbumAssetPeople(externalAlbumId, await requireImmichSettings())
    albumAssetPeopleCache.set(externalAlbumId, { data, expiresAt: Date.now() + ALBUM_PEOPLE_CACHE_TTL_MS })
    return data
  },

  // Backfills a thumbnail for a person discovered only through
  // getAlbumAssetPeople (i.e. not in the API key owner's own listPeople()
  // catalog) — same endpoint/helper listPeople() uses for its own people.
  async getPersonThumbnail(externalPersonId: string): Promise<string | null> {
    const creds = await requireImmichSettings()
    return fetchPersonThumbnailDataUri(externalPersonId, creds)
  },

  // Semantic (CLIP) search — see immichSmartSearch() above and
  // MediaProvider.smartSearch for the post-filtering contract.
  smartSearch: immichSmartSearch,
  smartSearchScope: immichSmartSearchScope,
}
