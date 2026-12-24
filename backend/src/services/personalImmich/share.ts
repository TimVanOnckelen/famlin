import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { prisma } from '../../db.js'
import { assertAttachmentLimit, getAllSettings } from '../settings.js'
import { getStorage } from '../storage/registry.js'
import { convertUpload, createUploadPreview } from '../uploadProcessing.js'
import { invalidateUploadCache } from '../uploads.js'
import { getPersonalImmichServer, withPersonalCreds } from './credentials.js'
import { downloadPersonalFile } from './download.js'
import { PersonalImmichError } from './errors.js'
import { requirePersonalCreds } from './http.js'
import { getPersonalAsset, isShareableAsset, personalImmichTimeouts, type PersonalAsset } from './library.js'
import type { ImmichCreds } from '../media/immich.js'

const CONCURRENCY = 3
// Immich's preview is a few hundred KB; this only stops a runaway response.
const MAX_STILL_BYTES = 30 * 1024 * 1024
const STILL_TYPES = ['image/jpeg', 'image/webp', 'image/png']

export interface SharedItem {
  assetId: string
  type: 'IMAGE' | 'VIDEO'
  url: string
  thumbnailUrl: string
}

interface Prepared {
  assetKey: string
  item: SharedItem
}

// Runs `work` over `items`, a few at a time. After a failure nothing new is
// started, and everything already running is waited for before it throws.
async function pooled<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = []
  let next = 0
  let failure: { error: unknown } | undefined
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (!failure && next < items.length) {
        const index = next++
        try {
          results[index] = await work(items[index])
        } catch (error) {
          failure ??= { error }
        }
      }
    })
  )
  if (failure) throw failure.error
  return results
}

async function prepare(
  creds: ImmichCreds,
  assetId: string,
  maxVideoSeconds: number,
  storedKeys: string[]
): Promise<Prepared> {
  const asset: PersonalAsset | null = await getPersonalAsset(creds, assetId)
  if (!asset || !isShareableAsset(asset)) throw new PersonalImmichError(400, 'assetNotShareable')
  const video = asset.type === 'VIDEO'
  if (video && (asset.durationSeconds ?? 0) > maxVideoSeconds) throw new PersonalImmichError(400, 'videoTooLong')

  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'famlin-immich-share-'))
  try {
    // Also the still of a video (and of a Live Photo).
    const source = path.join(scratch, 'preview')
    const { contentType } = await downloadPersonalFile(creds, `/assets/${assetId}/thumbnail?size=preview`, source, {
      maxBytes: MAX_STILL_BYTES,
      totalMs: personalImmichTimeouts.previewMs,
    })
    if (!STILL_TYPES.includes(contentType)) throw new PersonalImmichError(400, 'assetNotShareable')

    const assetKey = randomUUID()
    const thumbnailKey = `${assetKey}-thumbnail.jpg`
    const thumbnail = path.join(scratch, thumbnailKey)
    const display = path.join(scratch, `${assetKey}.jpg`)
    try {
      // Re-encoding drops EXIF, location included.
      await createUploadPreview(source, thumbnail, false)
      if (!video) await convertUpload(source, display, false)
    } catch {
      throw new PersonalImmichError(400, 'assetNotShareable')
    }
    const files = [[thumbnailKey, thumbnail]]
    if (!video) files.push([`${assetKey}.jpg`, display])
    for (const [key, filePath] of files) {
      storedKeys.push(key)
      await getStorage().put(key, { filePath })
    }
    return {
      assetKey,
      item: {
        assetId,
        type: asset.type,
        url: `/uploads/${assetKey}.${video ? 'mp4' : 'jpg'}`,
        thumbnailUrl: `/uploads/${thumbnailKey}`,
      },
    }
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true })
  }
}

// Turns assets of the member's own library into ordinary, not yet attached
// uploads plus their UploadSource. All or nothing. Always a new upload per
// share: each one gets its own audience.
export async function sharePersonalAssets(userId: string, assetIds: string[]): Promise<SharedItem[]> {
  await assertAttachmentLimit(assetIds.length)
  const own = await requirePersonalCreds(userId)
  const { maxVideoDurationSeconds } = await getAllSettings()
  const storedKeys: string[] = []
  try {
    const prepared = await withPersonalCreds(own, (creds) =>
      pooled(assetIds, CONCURRENCY, (id) => prepare(creds, id, maxVideoDurationSeconds, storedKeys))
    )
    const { serverUrl } = await getPersonalImmichServer()
    await prisma.$transaction(async (tx) => {
      // Shared lock: a disconnect or account change waits for this, or this
      // sees it, so nothing is shared behind a disconnect's back.
      await tx.$queryRaw`SELECT id FROM "UserImmichConnection" WHERE "userId" = ${userId} FOR SHARE`
      const row = await tx.userImmichConnection.findUnique({ where: { userId } })
      if (!row || row.immichUserId !== own.connection.immichUserId || row.serverUrl !== serverUrl) {
        throw new PersonalImmichError(409, 'immichNotConnected')
      }
      if (row.disconnectStatus) throw new PersonalImmichError(409, 'immichDisconnecting')
      for (const { assetKey, item } of prepared) {
        await tx.upload.create({
          data: {
            assetKey,
            uploaderId: userId,
            mediaUrl: item.url,
            thumbnailUrl: item.thumbnailUrl,
            mediaKind: item.type === 'VIDEO' ? 'video' : 'image',
            processingStatus: 'ready',
            source: {
              create: { ownerId: userId, immichUserId: own.connection.immichUserId, assetId: item.assetId },
            },
          },
        })
      }
    })
    invalidateUploadCache(prepared.map((p) => p.assetKey))
    return prepared.map((p) => p.item)
  } catch (err) {
    await Promise.allSettled(storedKeys.map((key) => getStorage().delete(key)))
    throw err
  }
}
