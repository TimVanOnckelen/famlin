import type { MediaAlbumLink } from '@prisma/client'
import { prisma } from '../../db.js'
import { getMediaProvider, mediaErrorKey, mediaErrorStatus } from './registry.js'
import { resolvePersonFilterForAlbum } from './personFilter.js'
import { attachEmbeddingPosts, type PhotoItem } from './photoTimeline.js'
import { MediaProviderError, type MediaProvider } from './types.js'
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
// account's own library. The `albumIds` scoping passed to the provider is
// only a hint (an older Immich may even reject it, see immich.ts, and then
// the search runs unscoped), so every returned asset is re-checked with
// isAssetInAlbum() against the link it is reported under — the same rule the
// asset proxy enforces — before it can reach a member. Never remove that.
//
// No relevance cut-off: Immich's smart search returns no scores, so a
// nonsense query still yields the "closest" photos. Documented limitation.

// Same URL-safe asset id shape the media proxy URLs accept
// (MEDIA_ASSET_PATH_REGEX in src/types.ts) — anything else would build a URL
// the proxy refuses, or worse, a path-like value.
const ASSET_ID_RE = /^[A-Za-z0-9_-]{1,255}$/

// Over-fetch bounds: CLIP always returns *something*, and post-filtering
// (album membership, person, mirror) makes provider pages sparse, so each
// album walks a few provider pages up to its own cap.
const PROVIDER_PAGE_SIZE = 100
const MAX_PAGES_PER_ALBUM = 3
const MAX_RESULTS_PER_ALBUM = 200
const MAX_RESULTS_PER_QUERY = 200

// The full, relevance-ordered result list per (group, linked albums, query,
// person) — paginated in memory by offset. Viewer-independent on purpose:
// the post enrichment (Circle visibility) runs per request on the page only.
const SEARCH_CACHE_TTL_MS = 5 * 60 * 1000
const SEARCH_CACHE_MAX_ENTRIES = 500
const searchCache = new Map<string, { items: PhotoItem[]; expiresAt: number }>()
const searchInFlight = new Map<string, Promise<BuildResult>>()

export function __clearPhotoSearchCacheForTests(): void {
  searchCache.clear()
  searchInFlight.clear()
}

function cacheSet(key: string, items: PhotoItem[]) {
  const now = Date.now()
  for (const [k, entry] of searchCache) {
    if (entry.expiresAt <= now) searchCache.delete(k)
  }
  while (searchCache.size >= SEARCH_CACHE_MAX_ENTRIES) {
    const oldest = searchCache.keys().next().value
    if (oldest === undefined) break
    searchCache.delete(oldest)
  }
  searchCache.set(key, { items, expiresAt: now + SEARCH_CACHE_TTL_MS })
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

type LinkOutcome = { ok: true; items: PhotoItem[] } | { ok: false; error: unknown }

// One linked album's relevance-ordered, post-filtered results.
async function searchOneLink(
  { link, provider }: SearchableLink,
  query: string,
  personId: string | undefined
): Promise<LinkOutcome> {
  try {
    let personAssetIds: Set<string> | null = null
    if (personId) {
      const result = await resolvePersonFilterForAlbum(link, personId)
      // No mapping on this provider / provider can't filter by person: this
      // album simply contributes nothing (same as the photo timeline).
      if (!result.ok) return { ok: true, items: [] }
      personAssetIds = result.assetIds
    }
    // Famlin's own uploads mirrored into this album (issue #420) are direct
    // uploads, which v1 doesn't search — and the timeline shows them from
    // their post, not the album copy. Skip them here too.
    const mirrored = await mirroredAssetIds(link.provider, link.externalAlbumId)

    const items: PhotoItem[] = []
    const seen = new Set<string>()
    let page = 1
    for (let i = 0; i < MAX_PAGES_PER_ALBUM && items.length < MAX_RESULTS_PER_ALBUM; i++) {
      // One album id per request: Immich's albumIds filter means "in ALL of
      // these albums", so several ids at once would match almost nothing.
      const result = await provider.smartSearch!(query, {
        albumIds: [link.externalAlbumId],
        page,
        size: PROVIDER_PAGE_SIZE,
      })
      for (const asset of result.assets) {
        if (items.length >= MAX_RESULTS_PER_ALBUM) break
        if (!ASSET_ID_RE.test(asset.id) || seen.has(asset.id)) continue
        seen.add(asset.id)
        if (mirrored.has(asset.id)) continue
        if (personAssetIds && !personAssetIds.has(asset.id)) continue
        // The security boundary — see the header comment.
        if (!(await provider.isAssetInAlbum(link.externalAlbumId, asset.id))) continue
        items.push({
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
        })
      }
      if (result.nextPage === null || result.assets.length === 0) break
      page = result.nextPage
    }
    return { ok: true, items }
  } catch (err) {
    console.warn(`photoSearch: search failed for album link ${link.id}:`, err)
    return { ok: false, error: err }
  }
}

// Round-robin across albums: providers return no scores, so each album's
// relevance order is kept and the albums take turns.
function interleave(lists: PhotoItem[][]): PhotoItem[] {
  const merged: PhotoItem[] = []
  const longest = Math.max(0, ...lists.map((l) => l.length))
  for (let i = 0; i < longest && merged.length < MAX_RESULTS_PER_QUERY; i++) {
    for (const list of lists) {
      if (i < list.length && merged.length < MAX_RESULTS_PER_QUERY) merged.push(list[i])
    }
  }
  return merged
}

type BuildResult = { ok: true; items: PhotoItem[]; cacheable: boolean } | { ok: false; error: unknown }

async function buildResults(
  searchable: SearchableLink[],
  query: string,
  personId: string | undefined
): Promise<BuildResult> {
  const outcomes = await Promise.all(searchable.map((s) => searchOneLink(s, query, personId)))
  const succeeded = outcomes.filter((o): o is { ok: true; items: PhotoItem[] } => o.ok)
  if (succeeded.length === 0) {
    const failed = outcomes.find((o): o is { ok: false; error: unknown } => !o.ok)
    return { ok: false, error: failed?.error }
  }
  // A partial failure is fail-soft, but not cached, so the failing album
  // rejoins as soon as it recovers.
  return { ok: true, items: interleave(succeeded.map((o) => o.items)), cacheable: succeeded.length === outcomes.length }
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
  const cached = searchCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    items = cached.items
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
      throw built.error
    }
    if (built.cacheable) cacheSet(cacheKey, built.items)
    items = built.items
  }

  const offset = decodeCursor(options.cursor)
  // Copies: the enrichment below is viewer-specific and must never be
  // written into the shared cached list.
  const page = items.slice(offset, offset + options.take).map((item) => ({ ...item }))
  const nextOffset = offset + page.length
  const nextCursor = page.length > 0 && nextOffset < items.length ? encodeCursor(nextOffset) : null

  await attachEmbeddingPosts(groupId, await visiblePostsWhereFor([groupId], viewerId), page)

  return { ok: true, items: page, nextCursor, searchable: true }
}
