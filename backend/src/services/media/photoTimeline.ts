import type { Prisma } from '@prisma/client'
import { prisma } from '../../db.js'
import { getMediaProvider } from './registry.js'
import { resolvePersonFilterForAlbum } from './personFilter.js'
import { mirroredUploadKeysWithPerson } from './mirrorPeople.js'
import type { MediaAssetSummary } from './types.js'
import { visiblePostsWhereFor } from '../circles.js'
import { mirroredAssetIds, uploadKeysIn } from '../mediaMirror.js'

// The merged, capture-date-ordered photo feed backing
// GET /api/media/groups/:groupId/photos — see routes/media.ts.
export interface PhotoItem {
  id: string
  source: 'album' | 'post'
  type: 'IMAGE' | 'VIDEO'
  takenAt: string
  width: number | null
  height: number | null
  thumbnailUrl: string
  previewUrl: string
  originalUrl: string
  albumName?: string
  linkId?: string
  assetId?: string
  postId?: string
  // For an album asset that a post embeds (picked via the linked-album
  // picker): the exact media-proxy URL stored in that post's
  // uploadedAssetUrls. Clients need the verbatim string to pin comments to
  // the photo (Comment.assetUrl matches by exact value). Only set together
  // with postId on source: 'album' items.
  postAssetUrl?: string
}

// --- Per-album asset listing cache -----------------------------------------
//
// listAlbumAssets() is a remote crawl (Immich) or a directory read (local),
// same cost profile as isAssetInAlbum()'s albumAssetIdsCache in immich.ts.
// The timeline paginates in-memory over every linked album's *full* asset
// list (see below), so without a cache a multi-page browse of the same grid
// would re-crawl every album once per page instead of once per minute.
// Mirrors albumAssetIdsCache's 60s TTL; kept local to this module rather than
// reusing immich.ts's cache since that one is Immich-specific and keyed
// differently (ids-only, not full summaries) — this needs to work for every
// provider.
//
// Stale-while-revalidate: an expired entry is served as-is while a single
// background refresh replaces it, so only the very first request for an
// album ever waits on the provider crawl — new assets show up one page-load
// after the TTL instead of making that page-load slow.
interface AlbumAssetsCacheEntry {
  // Newest capture first (ties: asset id descending) — the timeline's own
  // order, established once per crawl instead of once per requested page.
  assets: SortedAlbumAsset[]
  expiresAt: number
}
interface SortedAlbumAsset {
  asset: MediaAssetSummary
  takenAt: string
}

function sortAlbumAssets(assets: MediaAssetSummary[]): SortedAlbumAsset[] {
  return assets
    .map((asset) => ({ asset, takenAt: asset.takenAt ?? asset.addedAt ?? new Date(0).toISOString() }))
    .sort((a, b) => {
      if (a.takenAt !== b.takenAt) return a.takenAt < b.takenAt ? 1 : -1
      return a.asset.id < b.asset.id ? 1 : a.asset.id > b.asset.id ? -1 : 0
    })
}
const ALBUM_ASSETS_CACHE_TTL_MS = 60 * 1000
const albumAssetsCache = new Map<string, AlbumAssetsCacheEntry>()
const albumAssetsRefreshing = new Set<string>()

async function fetchAndCacheAlbumAssets(
  key: string,
  provider: string,
  externalAlbumId: string
): Promise<SortedAlbumAsset[]> {
  const mediaProvider = getMediaProvider(provider)
  if (!mediaProvider) return []

  const assets = sortAlbumAssets(await mediaProvider.listAlbumAssets(externalAlbumId))
  albumAssetsCache.set(key, { assets, expiresAt: Date.now() + ALBUM_ASSETS_CACHE_TTL_MS })
  return assets
}

async function listAlbumAssetsCached(provider: string, externalAlbumId: string): Promise<SortedAlbumAsset[]> {
  const key = `${provider}:${externalAlbumId}`
  const cached = albumAssetsCache.get(key)
  if (cached) {
    if (cached.expiresAt <= Date.now() && !albumAssetsRefreshing.has(key)) {
      albumAssetsRefreshing.add(key)
      fetchAndCacheAlbumAssets(key, provider, externalAlbumId)
        .catch((err) => {
          // Keep serving the stale entry; the next request retries.
          console.warn(`photoTimeline: background refresh failed for ${key}:`, err)
        })
        .finally(() => albumAssetsRefreshing.delete(key))
    }
    return cached.assets
  }

  return fetchAndCacheAlbumAssets(key, provider, externalAlbumId)
}

// Test-only escape hatch, mirrors __clearPersonTagCacheForTests — lets a test
// force a fresh crawl instead of waiting out the 60s TTL or leaking a stale
// entry into another test file.
export function __clearPhotoTimelineCacheForTests(): void {
  albumAssetsCache.clear()
  albumAssetsRefreshing.clear()
}

// --- Keyset cursor -----------------------------------------------------
//
// Not services/pagination.ts's paginationArgs/paginate: that helper assumes
// a single Prisma query cursoring on a row's own `id` column. This endpoint
// merges two heterogeneous sources (provider albums + post uploads) into one
// in-memory list sorted by an effective timestamp, so the cursor instead
// encodes a (timestamp, id) position in that merged, sorted list.
function encodeCursor(takenAt: string, id: string): string {
  return Buffer.from(`${takenAt}|${id}`, 'utf8').toString('base64url')
}

function decodeCursor(cursor: string): { takenAt: string; id: string } | null {
  let decoded: string
  try {
    decoded = Buffer.from(cursor, 'base64url').toString('utf8')
  } catch {
    return null
  }
  const sep = decoded.lastIndexOf('|')
  if (sep === -1) return null
  return { takenAt: decoded.slice(0, sep), id: decoded.slice(sep + 1) }
}

const UPLOAD_EXTENSION_TYPE: Record<string, 'IMAGE' | 'VIDEO'> = {
  jpg: 'IMAGE',
  jpeg: 'IMAGE',
  png: 'IMAGE',
  gif: 'IMAGE',
  webp: 'IMAGE',
  heic: 'IMAGE',
  heif: 'IMAGE',
  mp4: 'VIDEO',
  mov: 'VIDEO',
  m4v: 'VIDEO',
  webm: 'VIDEO',
}

function uploadAssetType(url: string): 'IMAGE' | 'VIDEO' {
  const ext = url.split('.').pop()?.toLowerCase() ?? ''
  return UPLOAD_EXTENSION_TYPE[ext] ?? 'IMAGE'
}

// Grid tiles render thumbnailUrl as a plain image, so for an upload it must
// be the `<uuid>-thumbnail.jpg` sibling (a video's poster frame, a photo's
// 400px copy), never the upload itself: an .mp4 there leaves the mobile tile
// blank (issue #604). Mirrors api-client's toThumbnailPath(); a missing
// sibling is generated on first request by the /uploads/ handler (see
// services/thumbnailBackfill.ts). GIFs never get one, so they keep their URL.
const THUMBNAIL_ELIGIBLE_EXTENSIONS = new Set([
  'jpg',
  'jpeg',
  'png',
  'webp',
  'heic',
  'heif',
  'mp4',
  'mov',
  'm4v',
  'webm',
])

function uploadThumbnailUrl(url: string): string {
  const dot = url.lastIndexOf('.')
  if (dot === -1 || !THUMBNAIL_ELIGIBLE_EXTENSIONS.has(url.slice(dot + 1).toLowerCase())) return url
  return `${url.slice(0, dot)}-thumbnail.jpg`
}

const MEDIA_PROXY_URL_RE = /^\/api\/(?:media|immich)\/assets\/([^/]+)\/([^/]+)\//
// Posts read per round on the post side; most carry at least one photo, so
// one round normally fills a page.
const POST_BATCH_MIN = 30

// Posts that embed one of these album assets via its media-proxy URL (picked
// from the linked-album picker): the album item gets that post's id and the
// verbatim stored URL — that's what lets clients offer like/comment/favorite
// on an album photo that was posted. The oldest post wins if several embed
// the same asset. Shared by the photo timeline and smart photo search
// (photoSearch.ts). `visible` must be the *viewer's* visiblePostsWhereFor()
// clause, so a Circle post the viewer can't read is never referenced —
// mutates `items` in place and is always computed per request, never cached.
export async function attachEmbeddingPosts(
  groupId: string,
  visible: Prisma.PostWhereInput,
  items: PhotoItem[]
): Promise<void> {
  const albumItems = items.filter((item) => item.source === 'album')
  if (albumItems.length === 0) return
  const prefixes = albumItems.flatMap((item) => [
    `/api/media/assets/${item.linkId}/${item.assetId}/`,
    `/api/immich/assets/${item.linkId}/${item.assetId}/`,
  ])
  const embedding = await prisma.$queryRaw<{ id: string }[]>`
    SELECT p."id" FROM "Post" p
    WHERE p."groupId" = ${groupId}
      AND EXISTS (
        SELECT 1 FROM unnest(p."uploadedAssetUrls") AS url, unnest(${prefixes}::text[]) AS prefix
        WHERE starts_with(url, prefix)
      )`
  if (embedding.length === 0) return
  const posts = await prisma.post.findMany({
    where: { AND: [visible, { id: { in: embedding.map((row) => row.id) } }] },
    select: { id: true, uploadedAssetUrls: true },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  })
  const postByProxyAsset = new Map<string, { postId: string; assetUrl: string }>()
  for (const post of posts) {
    for (const url of post.uploadedAssetUrls) {
      const match = MEDIA_PROXY_URL_RE.exec(url)
      if (!match) continue
      const key = `${match[1]}:${match[2]}`
      if (!postByProxyAsset.has(key)) postByProxyAsset.set(key, { postId: post.id, assetUrl: url })
    }
  }
  for (const item of albumItems) {
    const postRef = postByProxyAsset.get(`${item.linkId}:${item.assetId}`)
    if (postRef) {
      item.postId = postRef.postId
      item.postAssetUrl = postRef.assetUrl
    }
  }
}

export type PhotoTimelineResult =
  { ok: true; items: PhotoItem[]; nextCursor: string | null } | { ok: false; status: number; errorKey: string }

// Builds one group's merged photo timeline: every asset across the group's
// linked media albums, plus every directly-uploaded (/uploads/...) photo on
// the group's posts, ordered newest-capture-first.
export async function getGroupPhotoTimeline(
  groupId: string,
  // viewerId is required, not optional: the post half of this timeline is
  // subject to Circle privacy, and an optional viewer would make it easy for
  // a future caller to silently opt out of that filter.
  viewerId: string,
  options: { cursor?: string; take: number; personId?: string }
): Promise<PhotoTimelineResult> {
  // personId must be a mapped MediaPersonLink *somewhere* — mirrors the
  // single-album ?personId= filter's 404 (routes/media.ts). Checked once,
  // group-wide, rather than per-album: a provider the group happens to have
  // no linked album on shouldn't make an otherwise-valid personId look
  // unmapped, and a provider that simply isn't mapped for this personId
  // (while another linked album's provider is) just contributes zero photos
  // for that album below rather than erroring the whole request.
  if (options.personId) {
    const anyMapping = await prisma.mediaPersonLink.findFirst({ where: { externalPersonId: options.personId } })
    if (!anyMapping) return { ok: false, status: 404, errorKey: 'errors.mediaPersonLinkNotFound' }
  }

  // An unparseable cursor is treated as "start from the top" rather than a
  // 400 — cursors are opaque to clients, so a malformed one can only come
  // from a stale/corrupted value, and refusing the whole request over it
  // would be a worse experience than just restarting the feed.
  const cursor = options.cursor ? decodeCursor(options.cursor) : null
  // "Comes after the cursor" in the timeline's order: newest capture first,
  // ties by id descending (stable between items sharing a timestamp, e.g.
  // several uploads on one post).
  const isAfterCursor = (takenAt: string, id: string) =>
    !cursor || takenAt < cursor.takenAt || (takenAt === cursor.takenAt && id < cursor.id)
  // Each source below contributes at most this many items past the cursor.
  // The page is the first `take` of them merged, and one extra anywhere
  // means there is a next page — so no source is ever read in full, however
  // large the library gets.
  const want = options.take + 1

  const links = await prisma.mediaAlbumLink.findMany({ where: { groupId } })
  const candidates: PhotoItem[] = []

  // Album side — per-link fail-soft: a failing provider/album (network
  // error, misconfigured source, deleted album) logs and contributes zero
  // photos, never fails the whole request. Mirrors GET /groups/:groupId/albums
  // and the personTags.ts fail-soft doctrine.
  await Promise.all(
    links.map(async (link) => {
      let personAssetIds: Set<string> | null = null
      if (options.personId) {
        try {
          const result = await resolvePersonFilterForAlbum(link, options.personId)
          // Not ok here means either "this provider has no such mapping" or
          // "this provider can't filter by person at all" — neither is a
          // request-level error at the group level (see the comment above);
          // this album simply contributes nothing to a person-filtered
          // timeline.
          if (!result.ok) return
          personAssetIds = result.assetIds
        } catch (err) {
          console.warn(`photoTimeline: person filter failed for album link ${link.id}:`, err)
          return
        }
      }

      try {
        const [assets, mirrored] = await Promise.all([
          listAlbumAssetsCached(link.provider, link.externalAlbumId),
          // Famlin's own uploads mirrored into this album already appear
          // below from their post — skip the album copy (issue #420).
          mirroredAssetIds(link.provider, link.externalAlbumId),
        ])
        const itemId = (assetId: string) => `album:${link.id}:${assetId}`
        // The list is already in timeline order (and within one link the
        // item id orders like the asset id), so the first asset past the
        // cursor is found by bisection rather than by scanning the album.
        let low = 0
        let high = assets.length
        while (low < high) {
          const mid = (low + high) >> 1
          if (isAfterCursor(assets[mid].takenAt, itemId(assets[mid].asset.id))) high = mid
          else low = mid + 1
        }
        let taken = 0
        for (let index = low; index < assets.length && taken < want; index++) {
          const { asset, takenAt } = assets[index]
          if (personAssetIds && !personAssetIds.has(asset.id)) continue
          if (mirrored.has(asset.id)) continue
          taken++
          candidates.push({
            id: itemId(asset.id),
            source: 'album',
            type: asset.type,
            takenAt,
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
      } catch (err) {
        console.warn(`photoTimeline: failed to list assets for album link ${link.id}:`, err)
      }
    })
  )

  // Post-upload side: the group's posts that carry media, read newest first
  // in batches from the cursor's timestamp down, until enough photos are
  // collected. (A post's photos all share its createdAt, so everything at or
  // before the cursor's timestamp is fetched and the exact position is
  // settled per item by isAfterCursor.)
  const visible = await visiblePostsWhereFor([groupId], viewerId)
  const cursorDate = cursor ? new Date(cursor.takenAt) : null
  const postsWhere = {
    AND: [
      visible,
      { uploadedAssetUrls: { isEmpty: false } },
      ...(cursorDate && !Number.isNaN(cursorDate.getTime()) ? [{ createdAt: { lte: cursorDate } }] : []),
    ],
  }
  const batchSize = Math.max(want, POST_BATCH_MIN)
  let postItems = 0
  let lastPostId: string | undefined
  for (;;) {
    const posts = await prisma.post.findMany({
      where: postsWhere,
      select: { id: true, createdAt: true, uploadedAssetUrls: true },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: batchSize,
      ...(lastPostId ? { cursor: { id: lastPostId }, skip: 1 } : {}),
    })
    if (posts.length === 0) break
    lastPostId = posts[posts.length - 1].id

    // When person-filtering, a direct upload only matches through the face
    // data Immich has for its mirrored copy (issue #420's upload mirror, see
    // mirrorPeople.ts) — without the mirror, none match.
    let personUploadKeys: Set<string> | null = null
    if (options.personId) {
      const keys = posts.flatMap((post) =>
        uploadKeysIn(post.uploadedAssetUrls.filter((u) => u.startsWith('/uploads/')))
      )
      personUploadKeys = await mirroredUploadKeysWithPerson(keys, options.personId).catch((err) => {
        console.warn('photoTimeline: person filter failed for mirrored uploads:', err)
        return new Set<string>()
      })
    }
    for (const post of posts) {
      const takenAt = post.createdAt.toISOString()
      post.uploadedAssetUrls.forEach((url, index) => {
        // Only bare /uploads/... paths. A media-proxy URL
        // (/api/media/assets/... or the legacy /api/immich/assets/...)
        // stored in a post's uploadedAssetUrls is an album asset the client
        // picked from the linked-album picker — it's already covered by the
        // album side above, so including it again here would duplicate it
        // in the merged feed.
        if (!url.startsWith('/uploads/')) return
        if (personUploadKeys && !uploadKeysIn(url).some((key) => personUploadKeys.has(key))) return
        const id = `post:${post.id}:${index}`
        if (!isAfterCursor(takenAt, id)) return
        postItems++
        candidates.push({
          id,
          source: 'post',
          type: uploadAssetType(url),
          takenAt,
          width: null,
          height: null,
          thumbnailUrl: uploadThumbnailUrl(url),
          previewUrl: url,
          originalUrl: url,
          postId: post.id,
        })
      })
    }
    // Whole posts only, so a post's photos are never split across the
    // boundary of what was fetched.
    if (postItems >= want || posts.length < batchSize) break
  }

  // Newest capture first; tiebreak descending by id for a stable order
  // between items sharing an exact timestamp (e.g. several uploads on the
  // same post).
  candidates.sort((a, b) => {
    if (a.takenAt !== b.takenAt) return a.takenAt < b.takenAt ? 1 : -1
    return a.id < b.id ? 1 : -1
  })

  const page = candidates.slice(0, options.take)
  const hasMore = candidates.length > options.take
  const last = page[page.length - 1]
  const nextCursor = hasMore && last ? encodeCursor(last.takenAt, last.id) : null

  await attachEmbeddingPosts(groupId, visible, page)

  return { ok: true, items: page, nextCursor }
}
