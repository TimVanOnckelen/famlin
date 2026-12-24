import { api, getCurrentServerUrl, getCurrentMediaToken, setMediaToken } from './client'
import { isNotFoundError } from './features'

// Extensions the backend may have generated a `-thumbnail.jpg` sibling for
// (see backend/src/services/uploadVariants.ts) — .gif and video extensions
// never get one. Uploads made before that feature shipped also won't have
// one even if their extension is in this set; callers should fall back to
// the plain (non-variant) URL on a load error for that case.
const THUMBNAIL_ELIGIBLE_EXTENSIONS = new Set([
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.heic',
  '.heif',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
])

// Media-proxy URLs (/api/media/assets/<linkId>/<assetId>/<variant>.<ext>, and
// the legacy /api/immich/assets/... shape) carry the rendition as the last
// path segment, not in the filename — the backend's parseMediaAssetPath only
// accepts thumbnail.jpg/preview.jpg/original.<ext>, so a `-thumbnail.jpg`
// suffix there 404s (issue #386). Swap the segment instead.
// A member's own library (/api/personal-immich/assets/<assetId>/<variant>)
// follows the same rule, without a link id.
const MEDIA_PROXY_ASSET_PATH = /^(\/api\/(?:(?:media|immich)\/assets\/[^/]+|personal-immich\/assets)\/[^/]+\/)[^/]+$/

function toThumbnailPath(path: string): string {
  const proxyMatch = path.match(MEDIA_PROXY_ASSET_PATH)
  if (proxyMatch) return `${proxyMatch[1]}thumbnail.jpg`
  // Only local uploads have -thumbnail.jpg siblings; any other shape (an
  // external URL, an unknown path) is left as-is rather than guessed at.
  if (!path.startsWith('/uploads/')) return path
  const dotIndex = path.lastIndexOf('.')
  const ext = dotIndex >= 0 ? path.slice(dotIndex).toLowerCase() : ''
  if (!THUMBNAIL_ELIGIBLE_EXTENSIONS.has(ext)) return path
  return `${path.slice(0, dotIndex)}-thumbnail.jpg`
}

// Uploaded photos/videos require a media token (see backend app.ts's
// /uploads onRequest hook) — append the cached one as a query param so
// <Image>/<Video> sources, which can't attach custom headers, can still
// authenticate the GET. Pass variant: 'thumbnail' for small grid/list tiles;
// leave it unset everywhere else — the plain path already serves a
// backend-compressed display copy for new uploads (see uploadVariants.ts).
export function getUploadUrl(path: string, variant?: 'thumbnail'): string {
  const resolvedPath = variant === 'thumbnail' ? toThumbnailPath(path) : path
  const serverUrl = getCurrentServerUrl()
  // No server URL yet (pre-init) — return the raw path rather than a
  // "nullundefined"-style string; the caller has nothing usable to load yet.
  if (!serverUrl) return resolvedPath
  const token = getCurrentMediaToken()
  const query = token ? `?token=${encodeURIComponent(token)}` : ''
  return `${serverUrl}${resolvedPath}${query}`
}

// Uploading is the one request that routinely outlives the client's default
// 15s timeout (see client.ts) — a phone photo, let alone a video, can take
// minutes on mobile data, and an aborted upload surfaces to the user as an
// opaque "Network Error". Every upload call site must pass this.
export const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000

// Browser file upload — the single place web posts to /api/uploads, so the
// two things that silently break it live in one spot:
//   - Content-Type must be cleared. The shared client defaults to
//     application/json, and axios ≥1 *serializes FormData to JSON* when the
//     content type says JSON (`{"file":{}}`), so the bytes never leave the
//     browser and the route answers 406 "the request is not multipart".
//     Undefined lets the browser generate `multipart/form-data; boundary=...`
//     itself (mobile's uploadMedia clears it for the same reason).
//   - The default timeout is far too short for real photos/videos.
export interface UploadSessionMedia extends UploadProcessing {
  url: string
}
export interface UploadResult {
  urls: string[]
  sessionMedia?: UploadSessionMedia[]
}

async function sendUpload(
  files: File[],
  onProgress?: (fraction: number) => void,
  sessionId?: string,
  excludedKeys: string[] = []
): Promise<UploadResult> {
  const formData = new FormData()
  // The upload route walks every file part in the request, so one round trip
  // covers the whole batch (same as mobile's uploadMedia).
  for (const file of files) {
    formData.append('file', file)
  }
  const response = await api.post<UploadResult>('/uploads', formData, {
    headers: {
      'Content-Type': undefined,
      ...(sessionId ? { 'X-Upload-Session-Id': sessionId } : {}),
      ...(excludedKeys.length ? { 'X-Upload-Session-Exclude': JSON.stringify(excludedKeys) } : {}),
    },
    timeout: UPLOAD_TIMEOUT_MS,
    onUploadProgress: onProgress
      ? (event) => {
          if (event.total) onProgress(Math.min(1, event.loaded / event.total))
        }
      : undefined,
  })
  return response.data
}

export async function uploadFiles(files: File[], onProgress?: (fraction: number) => void): Promise<string[]> {
  return (await sendUpload(files, onProgress)).urls
}

export async function uploadFilesInSession(
  files: File[],
  sessionId: string,
  excludedKeys: string[] = []
): Promise<UploadResult> {
  return sendUpload(files, undefined, sessionId, excludedKeys)
}

let mediaTokenFetchedAt: number | null = null
const MEDIA_TOKEN_MAX_AGE_MS = 24 * 60 * 60 * 1000 // 24h

export async function refreshMediaToken(): Promise<void> {
  // The media token TTL (7d) is shorter than the session token TTL (30d), and
  // <Image>/<Video> requests bypass axios entirely (no 401 handler), so a
  // dropped request here has no other retry path — try a second time before
  // giving up.
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const response = await api.get<{ token: string }>('/uploads/media-token')
      setMediaToken(response.data.token)
      mediaTokenFetchedAt = Date.now()
      return
    } catch {
      if (attempt === 1) {
        // Deliberately keep whatever token is already cached: it's valid for
        // 7d and a transient refresh failure (offline, flaky connection) is
        // no reason to throw it away — dropping it turns every subsequent
        // <Image>/<Video> GET into a 401 with no retry path. Only the
        // freshness stamp is cleared, so ensureFreshMediaToken() retries on
        // the next foreground.
        mediaTokenFetchedAt = null
      }
    }
  }
}

// Called when the app returns to the foreground while a user is signed in —
// re-fetches the media token if it's missing (e.g. a previous refresh failed)
// or has gone stale, since nothing else proactively refreshes it.
export async function ensureFreshMediaToken(): Promise<void> {
  const isStale = mediaTokenFetchedAt === null || Date.now() - mediaTokenFetchedAt > MEDIA_TOKEN_MAX_AGE_MS
  if (!getCurrentMediaToken() || isStale) {
    await refreshMediaToken()
  }
}

export interface UploadProcessing {
  kind?: 'image' | 'video' | 'livePhoto'
  videoUrl?: string | null
  status: 'queued' | 'processing' | 'ready' | 'failed'
  url: string | null
  thumbnailUrl: string | null
  // Path of the untouched original, only for media shared from a member's
  // own Immich library (issue #660). Load it through getUploadUrl().
  originalUrl?: string | null
}

export function uploadKey(url: string): string | null {
  return (
    url.match(
      /\/uploads\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:-thumbnail)?\.[a-z0-9]+(?:\?|$)/i
    )?.[1] ?? null
  )
}

export async function fetchUploadProcessing(assetKey: string): Promise<UploadProcessing> {
  try {
    // requires-feature: uploadProcessing
    const response = await api.get<UploadProcessing>(`/uploads/status/${assetKey}`)
    return response.data
  } catch (error) {
    // Servers older than 0.8.7 have no status endpoint and 404 every request,
    // even though the upload itself loads fine — report it as ready so the UI
    // shows the photo instead of "processing failed" (null urls make callers
    // fall back to the original URL). Newer servers also 404 when the caller
    // can't read the upload, which is safe to map the same way: the image
    // request itself is refused too.
    if (isNotFoundError(error)) {
      return { status: 'ready', url: null, thumbnailUrl: null }
    }
    throw error
  }
}
