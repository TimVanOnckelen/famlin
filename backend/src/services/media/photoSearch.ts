import type { MediaAlbumLink } from '@prisma/client'
import { prisma } from '../../db.js'
import { getMediaProvider, mediaErrorKey, mediaErrorStatus } from './registry.js'
import { resolvePersonFilterForAlbum } from './personFilter.js'
import { attachEmbeddingPosts, type PhotoItem } from './photoTimeline.js'
import { MediaProviderError, type MediaAssetSummary, type MediaProvider, type MediaSmartSearchScope } from './types.js'
import { visiblePostsWhereFor } from '../circles.js'
import { mirroredAssetIds } from '../mediaMirror.js'

// Smart photo search across a family's linked albums — backs
// GET /api/media/groups/:groupId/search (issue #421, server feature
// `smartPhotoSearch`). Only providers implementing the optional
// MediaProvider.smartSearch take part (Immich's CLIP search today); direct
// /uploads/ photos are not searched in v1.
//
// SECURITY: the provider credential (the Famlin Immich API key) can read far
// more than the group's linked albums — other families' albums and the
// account's own library. The album scoping passed to the provider only
// narrows the search, so every returned asset is re-checked with
// isAssetInAlbum() against the link it is reported under — the same rule
// the asset proxy enforces — before it can reach a member. Never remove that.
// A provider that can't scope a search to an album at all (Immich < 1.135,
// see immich.ts) is not searched: `searchable: false`, never a library-wide
// search.
//
// No relevance cut-off: Immich's smart search returns no scores, so a
// nonsense query still yields the "closest" photos. Documented limitation.

// Same URL-safe asset id shape the media proxy URLs accept
// (MEDIA_ASSET_PATH_REGEX in src/types.ts) — anything else would build a URL
// the proxy refuses, or worse, a path-like value.
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,255}$/

// Over-fetch bounds: CLIP always returns *something*, and post-filtering
// (album membership, person, mirror) makes provider pages sparse, so each
// search walks a few provider pages up to its own cap. A 'per-album'
// provider runs one such walk per album, an 'any-album' one a single walk
// over all of the family's albums with larger pages (Immich 3.2–3.x answers
// one page only).
const PROVIDER_PAGE_SIZE = 100
const ANY_ALBUM_PAGE_SIZE = 250
const MAX_PROVIDER_PAGES = 3
const MAX_RESULTS_PER_WALK = 200
const MAX_RESULTS_PER_QUERY = 200

// The full, relevance-ordered result list per (group, linked albums, query,
// person) — paginated in memory by offset. Viewer-independent on purpose:
// the post enrichment (Circle visibility) runs per request on the page only.
// A partial result (some album failed) is cached briefly too: otherwise
// every page/keystroke would re-run the whole search, and the offset cursor
// could skip or repeat items as the failing album came and went.
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000
const PARTIAL_SEARCH_CACHE_TTL_MS = 60 * 1000
const SEARCH_CACHE_MAX_ENTRIES = 100
type CachedSearch = { items: PhotoItem[]; searchable: boolean }
const searchCache = new Map<string, CachedSearch & { expiresAt: number }>()
const searchInFlight = new Map<string, Promise<BuildResult>>()

export function __clearPhotoSearchCacheForTests(): void {
  searchCache.clear()
  searchInFlight.clear()
}

function cacheSet(key: string, value: CachedSearch, ttlMs: number) {
  const now = Date.now()
  for (const [k, entry] of searchCache) {
    if (entry.expiresAt <= now) searchCache.delete(k)
  }
  while (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
    const oldest = searchCache.keys().next().value
    if (oldest === undefined) break
    searchCache.delete(oldest)
  }
  searchCache.set(key, { ...value, expiresAt: now + ttlMs })
}

// Opaque offset cursor into the cached list. A malformed one restarts from
// the top, like the photo timeline's cursor.
function encodeCursor(offset: number): string {
  return Buffer.from(`o:${offset}`, 'utf8').toString('base64url')
}

function decodeCursor(cursor: string | undefined): number {
  if (!cursor) return 0
  const match = /^o:(\d{1,9})$/.exec(Buffer.from(cursor, 'base64url').toString('utf8'))
  return match ? Number(match[1]) : 0
}

export function normalizePhotoSearchQuery(q: string): string {
  return q.trim().replace(/\s+/g, ' ').toLowerCase()
}

type SearchableLink = { link: MediaAlbumLink; provider: MediaProvider }

// A linked album ready to have results attributed to it.
type LinkContext = SearchableLink & {
  // Famlin's own uploads mirrored into this album (issue #420).
  mirrored: Set<string>
  // The ?personId= filter's asset ids in this album, or null for no filter.
  personAssetIds: Set<string> | null
}

// A failure that already carries its translated key/status (a person
// filter's transient provider failure).
class PhotoSearchFailure extends Error {
  constructor(
    public status: number,
    public errorKey: string
  ) {
    super(errorKey)
  }
}

// One relevance-ordered list (an album, or all albums of an 'any-album'
// provider), or a failure. Lists are interleaved round-robin at the end.
type Outcome = { ok: true; items: PhotoItem[] } | { ok: false; error: unknown }

type Prepared = { kind: 'ready'; ctx: LinkContext } | { kind: 'skip' } | { kind: 'failed'; error: unknown }

async function prepareLink(s: SearchableLink, personId: string | undefined): Promise<Prepared> {
  try {
    let personAssetIds: Set<string> | null = null
    if (personId) {
      const result = await resolvePersonFilterForAlbum(s.link, personId)
      if (!result.ok) {
        // A transient provider failure is a failure (not "nobody here"),
        // so the result is only cached briefly.
        if (result.status >= 500)
          return { kind: 'failed', error: new PhotoSearchFailure(result.status, result.errorKey) }
        // No mapping on this provider / provider can't filter by person:
        // this album simply contributes nothing (same as the photo timeline).
        return { kind: 'skip' }
      }
      personAssetIds = result.assetIds
    }
    // Mirrored uploads are direct uploads, which v1 doesn't search — and the
    // timeline shows them from their post, not the album copy.
    const mirrored = await mirroredAssetIds(s.link.provider, s.link.externalAlbumId)
    return { kind: 'ready', ctx: { ...s, mirrored, personAssetIds } }
  } catch (err) {
    console.warn(`photoSearch: preparing album link ${s.link.id} failed:`, err)
    return { kind: 'failed', error: err }
  }
}

function toItem(link: MediaAlbumLink, asset: MediaAssetSummary): PhotoItem {
  return {
    id: `album:${link.id}:${asset.id}`,
    source: 'album',
    type: asset.type,
    takenAt: asset.takenAt ?? asset.addedAt ?? new Date(0).toISOString(),
    width: asset.width,
    height: asset.height,
    thumbnailUrl: `/api/media/assets/${link.id}/${asset.id}/thumbnail.jpg`,
    previewUrl: `/api/media/assets/${link.id}/${asset.id}/preview.jpg`,
    originalUrl: `/api/media/assets/${link.id}/${asset.id}/original.${asset.originalExt}`,
    albumName: link.albumName,
    linkId: link.id,
    assetId: asset.id,
  }
}

// Attributes an asset to the first of `contexts` (link order) it really
// belongs to — the security boundary, see the header comment — or null.
async function attribute(contexts: LinkContext[], asset: MediaAssetSummary): Promise<PhotoItem | null> {
  for (const ctx of contexts) {
    if (ctx.mirrored.has(asset.id)) continue
    if (ctx.personAssetIds && !ctx.personAssetIds.has(asset.id)) continue
    if (await ctx.provider.isAssetInAlbum(ctx.link.externalAlbumId, asset.id)) return toItem(ctx.link, asset)
  }
  return null
}

// Walks a few provider pages of one search scoped to `contexts`' albums,
// keeping the provider's relevance order.
async function walk(
  provider: MediaProvider,
  contexts: LinkContext[],
  query: string,
  size: number
): Promise<PhotoItem[]> {
  const albumIds = contexts.map((c) => c.link.externalAlbumId)
  const items: PhotoItem[] = []
  const seen = new Set<string>()
  let cursor: string | null = null
  for (let i = 0; i < MAX_PROVIDER_PAGES && items.length < MAX_RESULTS_PER_WALK; i++) {
    const result = await provider.smartSearch!(query, { albumIds, cursor, size })
    for (const asset of result.assets) {
      if (items.length >= MAX_RESULTS_PER_WALK) break
      if (!ASSET_ID_RE.test(asset.id) || seen.has(asset.id)) continue
      seen.add(asset.id)
      const item = await attribute(contexts, asset)
      if (item) items.push(item)
    }
    if (!result.next || result.assets.length === 0) break
    cursor = result.next
  }
  return items
}

async function walkOutcome(provider: MediaProvider, contexts: LinkContext[], query: string, size: number) {
  try {
    return { ok: true, items: await walk(provider, contexts, query, size) } satisfies Outcome
  } catch (err) {
    console.warn(`photoSearch: search failed for album link(s) ${contexts.map((c) => c.link.id).join(',')}:`, err)
    return { ok: false, error: err } satisfies Outcome
  }
}

// All of one provider's linked albums in this group.
async function searchProvider(
  provider: MediaProvider,
  links: SearchableLink[],
  query: string,
  personId: string | undefined
): Promise<{ supported: boolean; outcomes: Outcome[] }> {
  let scope: MediaSmartSearchScope
  try {
    scope = provider.smartSearchScope ? await provider.smartSearchScope() : 'per-album'
  } catch (err) {
    console.warn(`photoSearch: could not determine ${provider.id} smart search support:`, err)
    return { supported: true, outcomes: [{ ok: false, error: err }] }
  }
  if (scope === 'unsupported') return { supported: false, outcomes: [] }

  const prepared = await Promise.all(links.map((l) => prepareLink(l, personId)))
  const outcomes: Outcome[] = prepared.flatMap((p) => (p.kind === 'failed' ? [{ ok: false, error: p.error }] : []))
  const contexts = prepared.flatMap((p) => (p.kind === 'ready' ? [p.ctx] : []))
  if (contexts.length === 0) return { supported: true, outcomes }

  if (scope === 'per-album') {
    // Flat `albumIds` means "in ALL of these albums": one album a request.
    outcomes.push(...(await Promise.all(contexts.map((c) => walkOutcome(provider, [c], query, PROVIDER_PAGE_SIZE)))))
    return { supported: true, outcomes }
  }

  const together = await walkOutcome(provider, contexts, query, ANY_ALBUM_PAGE_SIZE)
  if (
    !together.ok &&
    contexts.length > 1 &&
    together.error instanceof MediaProviderError &&
    together.error.code === 'request_failed'
  ) {
    // One unreadable album (deleted on the Immich side, access revoked)
    // fails the whole combined request: retry album by album so the
    // others still answer.
    outcomes.push(...(await Promise.all(contexts.map((c) => walkOutcome(provider, [c], query, ANY_ALBUM_PAGE_SIZE)))))
  } else {
    outcomes.push(together)
  }
  return { supported: true, outcomes }
}

// Round-robin across lists: providers return no scores, so each list's
// relevance order is kept and the lists take turns.
function interleave(lists: PhotoItem[][]): PhotoItem[] {
  const merged: PhotoItem[] = []
  // One asset can sit in two linked albums; show it once (first album wins).
  const seenAssets = new Set<string>()
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest && merged.length < MAX_RESULTS_PER_QUERY; i++) {
    for (const list of lists) {
      if (i >= list.length || merged.length >= MAX_RESULTS_PER_QUERY) continue
      const key = list[i].assetId ?? list[i].id
      if (seenAssets.has(key)) continue
      seenAssets.add(key)
      merged.push(list[i])
    }
  }
  return merged
}

type BuildResult =
  { ok: true; items: PhotoItem[]; searchable: boolean; partial: boolean } | { ok: false; error: unknown }

async function buildResults(
  searchable: SearchableLink[],
  query: string,
  personId: string | undefined
): Promise<BuildResult> {
  const byProvider = new Map<string, { provider: MediaProvider; links: SearchableLink[] }>()
  for (const s of searchable) {
    const entry = byProvider.get(s.provider.id) ?? { provider: s.provider, links: [] }
    entry.links.push(s)
    byProvider.set(s.provider.id, entry)
  }
  const results = await Promise.all(
    [...byProvider.values()].map(({ provider, links }) => searchProvider(provider, links, query, personId))
  )
  if (!results.some((r) => r.supported)) return { ok: true, items: [], searchable: false, partial: false }

  const outcomes = results.flatMap((r) => r.outcomes)
  const succeeded = outcomes.flatMap((o) => (o.ok ? [o.items] : []))
  const failed = outcomes.flatMap((o) => (o.ok ? [] : [o.error]))
  if (succeeded.length === 0 && failed.length > 0) {
    // Prefer the actionable "smart search is switched off" over a generic
    // failure when several albums failed for different reasons.
    const disabled = failed.find((e) => e instanceof MediaProviderError && e.code === 'smart_search_disabled')
    return { ok: false, error: disabled ?? failed[0] }
  }
  return { ok: true, items: interleave(succeeded), searchable: true, partial: failed.length > 0 }
}

export type PhotoSearchResult =
  | { ok: true; items: PhotoItem[]; nextCursor: string | null; searchable: boolean }
  | { ok: false; status: number; errorKey: string }

export async function searchGroupPhotos(
  groupId: string,
  // Required: the postId enrichment is subject to Circle privacy.
  viewerId: string,
  options: { q: string; cursor?: string; take: number; personId?: string }
): Promise<PhotoSearchResult> {
  if (options.personId) {
    const anyMapping = await prisma.mediaPersonLink.findFirst({ where: { externalPersonId: options.personId } })
    if (!anyMapping) return { ok: false, status: 404, errorKey: 'errors.mediaPersonLinkNotFound' }
  }

  const links = await prisma.mediaAlbumLink.findMany({
    where: { groupId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const searchable: SearchableLink[] = []
  for (const link of links) {
    const provider = getMediaProvider(link.provider)
    if (provider?.smartSearch) searchable.push({ link, provider })
  }
  if (searchable.length === 0) return { ok: true, items: [], nextCursor: null, searchable: false }

  const query = normalizePhotoSearchQuery(options.q)
  // The group and its exact linked albums are part of the key: no result
  // list can ever be served to another family, and unlinking an album
  // invalidates results that referenced it.
  const linkKey = searchable.map(({ link }) => `${link.id}/${link.externalAlbumId}`).join(',')
  const cacheKey = JSON.stringify([groupId, linkKey, query, options.personId ?? ''])

  let items: PhotoItem[]
  let isSearchable: boolean
  const cached = searchCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    items = cached.items
    isSearchable = cached.searchable
  } else {
    let pending = searchInFlight.get(cacheKey)
    if (!pending) {
      pending = buildResults(searchable, query, options.personId).finally(() => searchInFlight.delete(cacheKey))
      searchInFlight.set(cacheKey, pending)
    }
    const built = await pending
    if (!built.ok) {
      if (built.error instanceof MediaProviderError) {
        return { ok: false, status: mediaErrorStatus(built.error), errorKey: mediaErrorKey(built.error) }
      }
      if (built.error instanceof PhotoSearchFailure) {
        return { ok: false, status: built.error.status, errorKey: built.error.errorKey }
      }
      throw built.error
    }
    cacheSet(
      cacheKey,
      { items: built.items, searchable: built.searchable },
      built.partial ? PARTIAL_SEARCH_CACHE_TTL_MS : SEARCH_CACHE_TTL_MS
    )
    items = built.items
    isSearchable = built.searchable
  }
  if (!isSearchable) return { ok: true, items: [], nextCursor: null, searchable: false }

  const offset = decodeCursor(options.cursor)
  // Copies: the enrichment below is viewer-specific and must never be
  // written into the shared cached list.
  const page = items.slice(offset, offset + options.take).map((item) => ({ ...item }))
  const nextOffset = offset + page.length
  const nextCursor = page.length > 0 && nextOffset < items.length ? encodeCursor(nextOffset) : null

  await attachEmbeddingPosts(groupId, await visiblePostsWhereFor([groupId], viewerId), page)

  return { ok: true, items: page, nextCursor, searchable: true }
}
