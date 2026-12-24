import { immichRequest, getImmichServerVersion, type ImmichCreds } from '../media/immich.js'
import { MediaProviderError } from '../media/types.js'

// Read access to one member's own Immich library (issue #660). Every call
// takes that member's credentials; nothing here knows the server-level key.

export interface PersonalAsset {
  id: string
  ownerId: string
  type: 'IMAGE' | 'VIDEO'
  visibility: string
  isTrashed: boolean
  originalFileName: string
  originalMimeType: string | null
  durationSeconds: number | null
  takenAt: string
  width: number | null
  height: number | null
}

export const IMMICH_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const MAX_REDIRECTS = 3

// Mutable so tests can shorten them.
export const personalImmichTimeouts = {
  // A whole JSON call.
  jsonMs: 15_000,
  // A whole thumbnail or preview.
  previewMs: 60_000,
  // Until the response starts, for streams whose length is unknown.
  headersMs: 30_000,
  // A whole "keep" download, and the longest it may receive nothing.
  downloadMs: 2 * 60 * 60_000,
  idleMs: 60_000,
}

export interface PersonalRequestInit extends RequestInit {
  timeoutMs?: number
  // Only bound the wait for the response; the caller watches the body.
  headersOnly?: boolean
}

// fetch() keeps x-api-key on a redirect to another origin (it only strips
// Authorization), so redirects are followed by hand and only within this
// Immich's own API.
export async function personalImmichRequest(
  path: string,
  creds: ImmichCreds,
  options: PersonalRequestInit = {}
): Promise<Response> {
  const { timeoutMs, headersOnly, signal, ...init } = options
  const deadline = new AbortController()
  const timer = setTimeout(
    () => deadline.abort(),
    headersOnly ? personalImmichTimeouts.headersMs : (timeoutMs ?? personalImmichTimeouts.jsonMs)
  )
  timer.unref()
  const combined = signal ? AbortSignal.any([signal, deadline.signal]) : deadline.signal
  const base = `${creds.serverUrl}/api`
  let target = path
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const res = await immichRequest(target, creds, { ...init, signal: combined, redirect: 'manual' })
      if (res.status < 300 || res.status >= 400) return res
      const location = res.headers.get('location')
      await res.body?.cancel()
      let next: string | null = null
      try {
        if (location) next = new URL(location, `${base}${target}`).href
      } catch {
        // An unparsable Location is refused below.
      }
      if (!next?.startsWith(`${new URL(base).href}/`)) break
      target = next.slice(new URL(base).href.length)
    }
  } finally {
    if (headersOnly) clearTimeout(timer)
  }
  console.warn(`Immich redirect refused for ${path}`)
  throw new MediaProviderError('immich', 'unreachable')
}

async function personalImmichJson<T>(path: string, creds: ImmichCreds, init?: RequestInit): Promise<T | null> {
  const res = await personalImmichRequest(path, creds, init)
  // Immich answers 400 both for a missing item and for one the key can't read.
  if (res.status === 400 || res.status === 404) return null
  if (!res.ok) {
    console.warn(`Immich request failed: ${init?.method ?? 'GET'} ${path} -> ${res.status}`)
    throw new MediaProviderError('immich', 'unreachable')
  }
  const data = (await res.json().catch(() => null)) as T | null
  if (data === null) throw new MediaProviderError('immich', 'unreachable')
  return data
}

interface RawAsset {
  id: string
  ownerId: string
  type: string
  visibility?: string
  isArchived?: boolean
  isTrashed?: boolean
  originalFileName?: string
  originalMimeType?: string
  duration?: string | number | null
  fileCreatedAt?: string
  localDateTime?: string
  width?: number | null
  height?: number | null
}

// Immich >= 3 reports milliseconds, older versions "H:MM:SS.ffffff".
export function parseImmichDuration(duration: string | number | null | undefined): number | null {
  if (typeof duration === 'number') return duration > 0 ? duration / 1000 : null
  const match = /^(\d+):(\d{1,2}):(\d{1,2}(?:\.\d+)?)$/.exec(duration ?? '')
  if (!match) return null
  const seconds = Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3])
  return seconds > 0 ? seconds : null
}

function toPersonalAsset(raw: RawAsset): PersonalAsset {
  const type = raw.type === 'VIDEO' ? 'VIDEO' : 'IMAGE'
  return {
    id: raw.id,
    ownerId: raw.ownerId,
    type,
    visibility: raw.visibility ?? (raw.isArchived ? 'archive' : 'timeline'),
    isTrashed: raw.isTrashed === true,
    originalFileName: raw.originalFileName ?? '',
    originalMimeType: raw.originalMimeType ?? null,
    durationSeconds: type === 'VIDEO' ? parseImmichDuration(raw.duration) : null,
    takenAt: raw.fileCreatedAt ?? raw.localDateTime ?? '',
    width: raw.width ?? null,
    height: raw.height ?? null,
  }
}

// Null when it doesn't exist or this key can't read it.
export async function getPersonalAsset(creds: ImmichCreds, assetId: string): Promise<PersonalAsset | null> {
  if (!IMMICH_UUID_RE.test(assetId)) return null
  const raw = await personalImmichJson<RawAsset>(`/assets/${assetId}`, creds)
  return raw ? toPersonalAsset(raw) : null
}

export function isShareableAsset(asset: PersonalAsset): boolean {
  return !asset.isTrashed && asset.visibility !== 'locked' && asset.visibility !== 'hidden'
}

// --- Paging --------------------------------------------------------------

export class InvalidCursorError extends Error {}

// Where to resume: an upstream page (its number or Immich's own cursor) and
// how many of its items were already looked at.
interface Position {
  u: string | null
  i: number
}

function decodeCursor(cursor: string | undefined): Position {
  if (!cursor) return { u: null, i: 0 }
  try {
    const { u, i } = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as Position
    if ((u === null || typeof u === 'string') && Number.isInteger(i) && i >= 0) return { u, i }
  } catch {
    // Handled below.
  }
  throw new InvalidCursorError()
}

const encodeCursor = (position: Position) => Buffer.from(JSON.stringify(position)).toString('base64url')

export interface PersonalAssetPage {
  items: PersonalAsset[]
  nextCursor: string | null
}

// Fixed, so a cursor's offset keeps meaning the same thing.
const UPSTREAM_PAGE_SIZE = 200
const MAX_UPSTREAM_PAGES = 10

// Fills `take` items that pass `keep`, reading further upstream pages when
// filtering leaves a page sparse.
async function fillPage(
  fetchPage: (token: string | null) => Promise<{ items: PersonalAsset[]; next: string | null }>,
  keep: (asset: PersonalAsset) => boolean,
  take: number,
  cursor: string | undefined
): Promise<PersonalAssetPage> {
  let { u, i } = decodeCursor(cursor)
  const items: PersonalAsset[] = []
  for (let n = 0; n < MAX_UPSTREAM_PAGES; n++) {
    const page = await fetchPage(u)
    for (let j = i; j < page.items.length; j++) {
      if (!keep(page.items[j])) continue
      items.push(page.items[j])
      if (items.length < take) continue
      const next = j + 1 < page.items.length ? { u, i: j + 1 } : page.next ? { u: page.next, i: 0 } : null
      return { items, nextCursor: next && encodeCursor(next) }
    }
    if (!page.next) return { items, nextCursor: null }
    u = page.next
    i = 0
  }
  return { items, nextCursor: encodeCursor({ u, i }) }
}

interface SearchResponse {
  assets?: { items?: RawAsset[]; nextPage?: string | null; nextCursor?: string | null }
}

async function searchMetadata(creds: ImmichCreds, body: Record<string, unknown>) {
  const data = await personalImmichJson<SearchResponse>('/search/metadata', creds, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  // A 400 here is a request this Immich doesn't understand, not a missing item.
  if (!data) throw new MediaProviderError('immich', 'unreachable')
  return {
    items: (data.assets?.items ?? []).map(toPersonalAsset),
    nextPage: data.assets?.nextPage ?? null,
    nextCursor: data.assets?.nextCursor ?? null,
  }
}

// The member's own timeline, newest first. Immich's search also returns
// partners' assets (and older versions ignore `visibility`), so everything is
// checked again here.
export async function listPersonalTimeline(
  creds: ImmichCreds,
  opts: { immichUserId: string; favorites?: boolean; take: number; cursor?: string }
): Promise<PersonalAssetPage> {
  return fillPage(
    async (token) => {
      // Immich returns `nextPage` as a string but only accepts a number.
      const result = await searchMetadata(creds, {
        visibility: 'timeline',
        order: 'desc',
        size: UPSTREAM_PAGE_SIZE,
        page: Number(token) || 1,
        ...(opts.favorites ? { isFavorite: true } : {}),
      })
      return { items: result.items, next: result.nextPage }
    },
    (asset) => asset.ownerId === opts.immichUserId && !asset.isTrashed && asset.visibility === 'timeline',
    opts.take,
    opts.cursor
  )
}

// --- Albums --------------------------------------------------------------

interface RawAlbum {
  id: string
  albumName: string
  assetCount: number
  albumThumbnailAssetId?: string | null
  ownerId?: string
  albumUsers?: Array<{ role?: string; user?: { id?: string } }>
  assets?: RawAsset[]
}

export interface PersonalAlbum {
  id: string
  name: string
  assetCount: number
  sharedWithMe: boolean
  thumbnailAssetId: string | null
}

// Owned plus shared-with-me. Older Immich needs the separate `shared=true`
// call; newer versions ignore it and return everything both times.
export async function listPersonalAlbums(creds: ImmichCreds, immichUserId: string): Promise<PersonalAlbum[]> {
  const lists = await Promise.all(
    ['/albums', '/albums?shared=true'].map(async (path) => {
      const albums = await personalImmichJson<RawAlbum[]>(path, creds)
      if (!albums) throw new MediaProviderError('immich', 'unreachable')
      return albums
    })
  )
  const byId = new Map(lists.flat().map((album) => [album.id, album]))
  return [...byId.values()]
    .filter((album) => IMMICH_UUID_RE.test(album.id))
    .map((album) => {
      const owner = album.ownerId ?? album.albumUsers?.find((u) => u.role === 'owner')?.user?.id
      const thumbnail = album.albumThumbnailAssetId
      return {
        id: album.id,
        name: album.albumName,
        assetCount: album.assetCount,
        sharedWithMe: owner !== undefined && owner !== immichUserId,
        thumbnailAssetId: thumbnail && IMMICH_UUID_RE.test(thumbnail) ? thumbnail : null,
      }
    })
}

// Null when the album doesn't exist or this key can't read it.
export async function listPersonalAlbumAssets(
  creds: ImmichCreds,
  albumId: string,
  opts: { take: number; cursor?: string }
): Promise<PersonalAssetPage | null> {
  if (!IMMICH_UUID_RE.test(albumId)) return null
  // Also the access check: nothing is searched for an unreadable album.
  const album = await personalImmichJson<RawAlbum>(`/albums/${albumId}`, creds)
  if (!album) return null

  // Immich before 3.0 lists the assets here, including other users' ones.
  const embedded =
    album.assets && (album.assets.length > 0 || album.assetCount === 0) ? album.assets.map(toPersonalAsset) : null
  const version = embedded ? null : await getImmichServerVersion(creds, personalImmichRequest)
  // From 3.2 only the structured filter finds other users' assets in a shared
  // album (see the smart search notes in services/media/immich.ts).
  const structured = !!version && (version.major > 3 || (version.major === 3 && version.minor >= 2))

  return fillPage(
    async (token) => {
      if (embedded) {
        return { items: [...embedded].sort((a, b) => b.takenAt.localeCompare(a.takenAt)), next: null }
      }
      if (structured) {
        const result = await searchMetadata(creds, {
          filter: { albumIds: { any: [albumId] }, trashedAt: { eq: null } },
          size: UPSTREAM_PAGE_SIZE,
          ...(token ? { cursor: token } : {}),
        })
        return { items: result.items, next: result.nextCursor }
      }
      const result = await searchMetadata(creds, {
        albumIds: [albumId],
        size: UPSTREAM_PAGE_SIZE,
        page: Number(token) || 1,
      })
      return { items: result.items, next: result.nextPage }
    },
    isShareableAsset,
    opts.take,
    opts.cursor
  )
}
