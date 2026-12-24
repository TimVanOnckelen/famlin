import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { UploadSource } from '@prisma/client'
import { prisma } from '../../db.js'
import { getStorageConfiguration } from '../storage/registry.js'
import { withStorageKeys } from '../storage/locks.js'
import { uploadLifecycleKey, uploadSourceKey } from '../uploadSources.js'
import { convertUpload } from '../uploadProcessing.js'
import { personalCredsFor, withPersonalCreds } from './credentials.js'
import { downloadPersonalFile, fetchPersonalPlayback } from './download.js'
import { PersonalImmichError } from './errors.js'
import { getPersonalAsset, isShareableAsset } from './library.js'

const EXTENSION_RE = /^\.[A-Za-z0-9]{1,8}$/
const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'video/mp4': '.mp4',
  'video/quicktime': '.mov',
  'video/webm': '.webm',
}

// The member's own file name, safe as the last segment of a storage path. The
// extension ends up in the storage key, so anything unusual is replaced.
export function safeOriginalName(name: string, mimeType?: string | null): string {
  let base = path.basename(name.replace(/\\/g, '/')).replace(/\p{Cc}/gu, '')
  if (base === '.' || base === '..') base = ''
  let ext = path.extname(base)
  const stem = base.slice(0, base.length - ext.length)
  if (!EXTENSION_RE.test(ext)) ext = EXTENSIONS[mimeType ?? ''] ?? ''
  return `${(stem || 'original').slice(0, 100 - ext.length)}${ext}`
}

// "keep": copies the original (and a video's playable mp4) into Famlin's own
// storage, so the upload no longer needs Immich. keptAt is only set once
// every byte is stored.
// `check` throws once this run may no longer write.
export async function keepSource(
  source: UploadSource,
  { signal, check }: { signal?: AbortSignal; check?: () => Promise<void> } = {}
): Promise<void> {
  const upload = await prisma.upload.findUnique({ where: { assetKey: source.assetKey } })
  if (!upload) return
  const own = await personalCredsFor(source.ownerId)
  if (!own || own.connection.immichUserId !== source.immichUserId) {
    throw new PersonalImmichError(409, 'immichReconnect')
  }
  const video = upload.mediaKind === 'video'
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'famlin-immich-keep-'))
  try {
    const original = path.join(scratch, 'original')
    let playable: string | null = null
    const name = await withPersonalCreds(own, async (creds) => {
      const asset = await getPersonalAsset(creds, source.assetId)
      if (!asset || !isShareableAsset(asset)) throw new PersonalImmichError(400, 'assetNotShareable')
      await downloadPersonalFile(creds, `/assets/${source.assetId}/original`, original, { signal })
      if (video) {
        const { path: playbackPath, res } = await fetchPersonalPlayback(creds, source.assetId, {
          headers: { Accept: '*/*' },
          signal,
          headersOnly: true,
        })
        await res.body?.cancel()
        const downloaded = path.join(scratch, 'playback')
        const { contentType } = await downloadPersonalFile(creds, playbackPath, downloaded, { signal })
        playable = downloaded
        if (contentType !== 'video/mp4') {
          playable = path.join(scratch, 'playback.mp4')
          await convertUpload(downloaded, playable, true)
        }
      }
      return safeOriginalName(asset.originalFileName, asset.originalMimeType)
    })

    // Recorded before the file is written, so deleting the upload also finds
    // what a crash left behind. A retry reuses the name for the same reason.
    const sourceFilename = upload.sourceFilename ?? `${source.assetKey}/${name}`
    await check?.()
    await prisma.upload.updateMany({ where: { assetKey: source.assetKey }, data: { sourceFilename } })
    const files: [string, string][] = [[uploadSourceKey(sourceFilename), original]]
    if (playable) files.push([`${source.assetKey}.mp4`, playable])
    await withStorageKeys([...files.map(([key]) => key), uploadLifecycleKey(source.assetKey)], async (tx) => {
      // Deleted meanwhile, or another run got there first.
      const current = await tx.uploadSource.findUnique({ where: { assetKey: source.assetKey } })
      if (!current || current.keptAt) return
      const { backend } = getStorageConfiguration().primary
      const stored: string[] = []
      try {
        for (const [key, filePath] of files) {
          stored.push(key)
          await check?.()
          await backend.put(key, { filePath })
        }
        await check?.()
        await tx.uploadSource.update({
          where: { assetKey: source.assetKey },
          data: { keptAt: new Date(), keepError: null },
        })
      } catch (err) {
        await Promise.allSettled(stored.map((key) => backend.delete(key)))
        throw err
      }
    })
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true })
  }
}
