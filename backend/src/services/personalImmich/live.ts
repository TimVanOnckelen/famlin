import { prisma } from '../../db.js'
import { parseRangeHeader } from '../storage/http.js'
import { personalCredsFor, withPersonalCreds } from './credentials.js'
import { fetchPersonalPlayback } from './download.js'
import { getPersonalAsset, isShareableAsset, personalImmichRequest, type PersonalAsset } from './library.js'

// Serving a shared asset live from Immich with its owner's key. The caller
// has already checked canReadUpload for the requester; the asset id comes
// from the UploadSource row, never from a client.

// A video player asks for many ranges in a row; this also bounds how long an
// asset trashed or locked in Immich keeps being served.
const ASSET_TTL_MS = 60_000
const assetCache = new Map<string, { asset: PersonalAsset | null; expiresAt: number }>()

export function __resetLiveAssetCacheForTests(): void {
  assetCache.clear()
}

export interface LiveAsset {
  response: Response
  asset: PersonalAsset
}

// Null when it can't be served: no longer connected as the same Immich user,
// asset gone, trashed or locked, or Immich unreachable.
export async function openLiveAsset(
  assetKey: string,
  kind: 'playback' | 'original',
  range?: string,
  signal?: AbortSignal
): Promise<LiveAsset | null> {
  const source = await prisma.uploadSource.findUnique({ where: { assetKey } })
  if (!source || source.keptAt) return null
  const own = await personalCredsFor(source.ownerId)
  if (!own || own.connection.immichUserId !== source.immichUserId) return null

  try {
    return await withPersonalCreds(own, async (creds) => {
      // The stored key is part of the cache key: a new key starts afresh.
      const cacheKey = `${own.connection.id}:${own.connection.encryptedApiKey}:${source.assetId}`
      let cached = assetCache.get(cacheKey)
      if (!cached || cached.expiresAt <= Date.now()) {
        const asset = await getPersonalAsset(creds, source.assetId)
        cached = { asset, expiresAt: Date.now() + ASSET_TTL_MS }
        if (assetCache.size >= 1000) assetCache.delete(assetCache.keys().next().value!)
        assetCache.set(cacheKey, cached)
      }
      const { asset } = cached
      if (!asset || !isShareableAsset(asset)) return null
      // Only a single byte range is passed on.
      const init = {
        headers: { Accept: '*/*', ...(range && parseRangeHeader(range) ? { Range: range } : {}) },
        signal,
        headersOnly: true,
      }
      const response =
        kind === 'playback'
          ? (await fetchPersonalPlayback(creds, source.assetId, init)).res
          : await personalImmichRequest(`/assets/${source.assetId}/original`, creds, init)
      if (!response.ok && response.status !== 416) {
        await response.body?.cancel()
        return null
      }
      return { response, asset }
    })
  } catch {
    return null
  }
}
