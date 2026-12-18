import path from 'path'
import { prisma } from '../db.js'
import { getStorageConfiguration } from './storage/registry.js'
import { withStorageKeys } from './storage/locks.js'
import { uploadSourceKey, uploadLifecycleKey } from './uploadSources.js'
import { isCircleMember } from './circles.js'
import { DERIVED_DIR_NAME } from './uploadVariants.js'
import { canReadChatConversationUpload } from './chatConversations.js'

// Authorization for /uploads/* — see the Upload model in schema.prisma for
// why a reverse index table is the only practical way to answer "who is
// allowed to read this file".

const THUMBNAIL_SUFFIX = '-thumbnail'

// Maps any rendition of an upload back to the single key that identifies it:
//   uploads/<uuid>.jpg            -> <uuid>
//   uploads/<uuid>-thumbnail.jpg  -> <uuid>   (grid tile / video poster)
//   uploads/<uuid>.mp4            -> <uuid>
// A UUID never ends in "-thumbnail", so stripping that suffix is unambiguous.
// Getting this wrong would leave thumbnails unprotected, which is the whole
// asset at 400px — tests/circles-uploads.test.ts pins every rendition shape.
export function uploadAssetKey(pathOrFilename: string): string {
  const nestedOriginal = /(?:^|\/)originals\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\//i.exec(
    pathOrFilename
  )
  if (nestedOriginal) return nestedOriginal[1]
  const filename = pathOrFilename.split('/').pop() ?? ''
  const dot = filename.lastIndexOf('.')
  const stem = dot === -1 ? filename : filename.slice(0, dot)
  return stem.endsWith(THUMBNAIL_SUFFIX) ? stem.slice(0, -THUMBNAIL_SUFFIX.length) : stem
}

type UploadRow = {
  assetKey: string
  uploaderId: string | null
  circleId: string | null
  bound: boolean
  groupIds: string[]
  serverWide: boolean
  chatConversationId: string | null
  participantUserIds: string[]
  livePhoto?: { assetKey: string } | null
  // Optional like livePhoto: callers building a row by hand needn't set it.
  processingStatus?: string
}

// Who an upload is for, as set by the site that attaches it:
//   - a group scope: members of any of `groupIds` (every cross-post target),
//     narrowed to one circle's members when `circleId` is set;
//   - SERVER_WIDE: any authenticated user. Only user avatars use this — they
//     show up in every group their owner belongs to.
export type UploadScope = { groupIds: string[]; circleId?: string | null } | typeof SERVER_WIDE
export const SERVER_WIDE = 'server-wide' as const

// Every /uploads/ request pays this lookup, so the rows are cached and
// invalidated on write (the getAllSettings pattern), which is what keeps a
// freshly posted photo from staying "unbound" and unreadable to everyone
// else. The short expiry below only covers writes this process can't see.
const rowCache = new Map<string, { row: UploadRow | null; expiresAt: number }>()
const ROW_CACHE_MAX = 5000
// Writes in this process invalidate the entry at once (below). The expiry is
// for a write made by another replica, which this process never hears about:
// without it a row cached as "unbound" just before the post was published
// elsewhere would stay unreadable to everyone but its uploader, and a
// re-scoped one readable, until a restart.
const ROW_CACHE_TTL_MS = 15_000

function cacheRow(assetKey: string, row: UploadRow | null): void {
  // Cheap bound on memory: an LRU would be better, but this cache exists to
  // absorb repeat hits on a feed's worth of images, and dropping the oldest
  // insert is good enough for that.
  if (rowCache.size >= ROW_CACHE_MAX) {
    const oldest = rowCache.keys().next().value
    if (oldest !== undefined) rowCache.delete(oldest)
  }
  rowCache.set(assetKey, { row, expiresAt: Date.now() + ROW_CACHE_TTL_MS })
}

export function invalidateUploadCache(assetKeys?: string[]): void {
  if (!assetKeys) return rowCache.clear()
  for (const key of assetKeys) rowCache.delete(key)
}

async function getUploadRow(assetKey: string): Promise<UploadRow | null> {
  const cached = rowCache.get(assetKey)
  if (cached && cached.expiresAt > Date.now()) return cached.row
  // Re-insert rather than overwrite, so the oldest-first eviction above keeps
  // meaning "least recently loaded".
  rowCache.delete(assetKey)
  const row = await prisma.upload.findUnique({
    where: { assetKey },
    select: {
      assetKey: true,
      uploaderId: true,
      circleId: true,
      bound: true,
      groupIds: true,
      serverWide: true,
      chatConversationId: true,
      participantUserIds: true,
      livePhoto: { select: { assetKey: true } },
      processingStatus: true,
    },
  })
  cacheRow(assetKey, row)
  return row
}

// Whether the files behind this /uploads/ path have reached their final
// form. While a conversion is queued or running, the preview thumbnail made
// at upload time is later replaced by the converted one under the same URL,
// so only a settled upload may be cached by the viewer. An upload without a
// row predates conversions and never changes.
export async function isUploadSettled(pathOrFilename: string): Promise<boolean> {
  const row = await getUploadRow(uploadAssetKey(pathOrFilename))
  return !row || (row.processingStatus ?? 'ready') === 'ready'
}

// Can `userId` read the file at this /uploads/ path?
//
//   - no row at all -> yes. Uploads predating the Upload table have no row;
//     the uploadScopeBackfill job (services/uploadScopeBackfill.ts, #184
//     step 5a) gives every referenced one a row. Failing closed here is a
//     separate release (step 5b), so a reference the backfill misses can't
//     break live media.
//   - circle-scoped -> only members of that circle. A dangling circleId (the
//     circle was deleted) matches nobody, which is the intended fail-closed
//     behaviour: a deleted circle's media must not revert to family-wide.
//   - unbound       -> only the uploader. This is a composer draft that was
//     never attached to a post, comment, message or avatar.
//   - server-wide   -> any authenticated user (avatars).
//   - group-scoped  -> only current members of at least one of its groups,
//     so removing someone from a group revokes their media access along
//     with their post access. Membership is checked live (like
//     isCircleMember), not cached, so revocation is immediate.
//   - otherwise     -> any authenticated user: a legacy row bound before
//     group scoping existed, which the same backfill scopes.
export async function canReadUpload(pathOrFilename: string, userId: string): Promise<boolean> {
  const row = await getUploadRow(uploadAssetKey(pathOrFilename))
  if (!row) return true
  if (row.livePhoto) return canReadUpload(`/uploads/${row.livePhoto.assetKey}.jpg`, userId)
  return isUploadRowReadable(row, userId, {
    inCircle: (circleId) => isCircleMember(circleId, userId),
    inChatConversation: (conversationId) => canReadChatConversationUpload(conversationId, userId),
    inAnyGroup: async (groupIds) =>
      !!(await prisma.groupMember.findFirst({
        where: { userId, groupId: { in: groupIds } },
        select: { id: true },
      })),
  })
}

export type UploadScopeRow = Pick<
  UploadRow,
  'uploaderId' | 'circleId' | 'bound' | 'groupIds' | 'serverWide' | 'chatConversationId' | 'participantUserIds'
>

// THE readability rule for one Upload row (see canReadUpload above), with
// the membership lookups left to the caller: canReadUpload checks them live
// per request, the member export (services/memberExport.ts) against sets it
// loaded once. Never re-implement it elsewhere.
export async function isUploadRowReadable(
  row: UploadScopeRow,
  userId: string,
  viewer: {
    inCircle: (circleId: string) => boolean | Promise<boolean>
    inChatConversation?: (conversationId: string) => boolean | Promise<boolean>
    inAnyGroup: (groupIds: string[]) => boolean | Promise<boolean>
  }
): Promise<boolean> {
  if (row.chatConversationId) {
    return (await viewer.inChatConversation?.(row.chatConversationId)) ?? false
  }
  if (row.participantUserIds.length > 0) return false
  if (row.circleId) return viewer.inCircle(row.circleId)
  if (!row.bound) return row.uploaderId === userId
  if (row.serverWide) return true
  if (row.groupIds.length > 0) return viewer.inAnyGroup(row.groupIds)
  return true
}

// Called by POST /api/uploads for every file it writes. The row starts
// unbound: until the client actually attaches it to something, only the
// uploader can read it back.
export async function recordUpload(assetPath: string, uploaderId: string): Promise<void> {
  const assetKey = uploadAssetKey(assetPath)
  await prisma.upload.upsert({
    where: { assetKey },
    create: { assetKey, uploaderId },
    update: {},
  })
  invalidateUploadCache([assetKey])
}

// THE single place an upload's audience is set. Called from every site that
// attaches an upload to something a user can see — post create/edit, comment
// create, chat message, avatar, circle avatar, and the trip check-in / album
// photo interactions — with the group(s) the thing it's attached to lives in
// (every sibling's group for a cross-post), plus its circle if it has one.
//
// An upload's audience is set exactly once, by its own uploader, when it is
// first attached: only rows that are still unbound AND were uploaded by
// `uploaderId` are touched. Every attach site accepts any well-formed
// /uploads/ path from the client, so without both conditions anyone who knew
// a photo's URL could re-scope it — widen a circle-private photo to the whole
// server (e.g. by setting it as their avatar after being removed from the
// circle) or narrow someone else's family photo into a circle to hide it.
// Referencing an already-bound upload again leaves its audience as-is, with
// one exception: the uploader re-sharing their own group-scoped photo into
// another group's post/comment/chat ADDS that group (never replaces), so the
// new audience can see it. Nothing else widens — a circle photo reused
// elsewhere stays circle-only, a group photo set as an avatar doesn't become
// server-wide, and a legacy row with no groups (currently readable by
// everyone) isn't touched, since giving it one group would narrow it.
//
// Assets with no Upload row (uploads predating the table) are simply not
// matched and stay on the legacy path. Server-side copies made by
// services/media/copyAsset.ts get their row from recordServerCopy below.
export async function bindAssetsToScope(
  assetPaths: (string | null | undefined)[],
  scope: UploadScope,
  uploaderId: string,
  tx: { upload: { updateMany: typeof prisma.upload.updateMany } } = prisma
): Promise<void> {
  const assetKeys = [...new Set(assetPaths.filter((p): p is string => !!p).map(uploadAssetKey))]
  if (assetKeys.length === 0) return
  const livePhotos = await prisma.upload.findMany({
    where: { assetKey: { in: assetKeys } },
    select: { motionAssetKey: true, livePhoto: { select: { assetKey: true } } },
  })
  for (const photo of livePhotos) {
    for (const related of [photo.motionAssetKey, photo.livePhoto?.assetKey]) {
      if (related && !assetKeys.includes(related)) assetKeys.push(related)
    }
  }

  await tx.upload.updateMany({
    where: {
      assetKey: { in: assetKeys },
      uploaderId,
      bound: false,
      chatConversationId: null,
      participantUserIds: { isEmpty: true },
    },
    data: scopeData(scope),
  })

  if (scope !== SERVER_WIDE && !scope.circleId) {
    // One update per group keeps groupIds duplicate-free: a post edit
    // re-binds every photo it keeps, with groups the rows already carry.
    for (const groupId of new Set(scope.groupIds)) {
      await tx.upload.updateMany({
        where: {
          assetKey: { in: assetKeys },
          uploaderId,
          bound: true,
          circleId: null,
          serverWide: false,
          chatConversationId: null,
          participantUserIds: { isEmpty: true },
          NOT: [{ groupIds: { isEmpty: true } }, { groupIds: { has: groupId } }],
        },
        data: { groupIds: { push: groupId } },
      })
    }
  }
  invalidateUploadCache(assetKeys)
}

function scopeData(scope: UploadScope) {
  return scope === SERVER_WIDE
    ? {
        bound: true,
        uploadSessionId: null,
        serverWide: true,
        circleId: null,
        groupIds: [],
        chatConversationId: null,
        participantUserIds: [],
      }
    : {
        bound: true,
        uploadSessionId: null,
        serverWide: false,
        circleId: scope.circleId ?? null,
        groupIds: [...new Set(scope.groupIds)],
        chatConversationId: null,
        participantUserIds: [],
      }
}

export async function claimConversationAttachment(
  assetPath: string,
  uploaderId: string,
  conversationId: string,
  participantUserIds: string[],
  tx: {
    upload: {
      updateMany: typeof prisma.upload.updateMany
      findUnique: typeof prisma.upload.findUnique
    }
  }
): Promise<boolean> {
  const assetKey = uploadAssetKey(assetPath)
  const conversationScope = {
    bound: true,
    uploadSessionId: null,
    serverWide: false,
    circleId: null,
    groupIds: [],
    chatConversationId: conversationId,
    participantUserIds: [...new Set(participantUserIds)].sort(),
  }
  const { count } = await tx.upload.updateMany({
    where: { assetKey, uploaderId, bound: false, chatConversationId: null },
    data: conversationScope,
  })
  if (count !== 1) return false

  const photo = await tx.upload.findUnique({
    where: { assetKey },
    select: { motionAssetKey: true },
  })
  if (photo?.motionAssetKey) {
    await tx.upload.updateMany({
      where: { assetKey: photo.motionAssetKey, uploaderId, bound: false, chatConversationId: null },
      data: conversationScope,
    })
    invalidateUploadCache([photo.motionAssetKey])
  }
  invalidateUploadCache([assetKey])
  return true
}

export async function canBindOwnedUploadToFamily(
  assetPath: string,
  uploaderId: string,
  tx: { upload: { findUnique: typeof prisma.upload.findUnique } }
): Promise<boolean> {
  const row = await tx.upload.findUnique({
    where: { assetKey: uploadAssetKey(assetPath) },
    select: {
      uploaderId: true,
      bound: true,
      circleId: true,
      groupIds: true,
      serverWide: true,
      chatConversationId: true,
      participantUserIds: true,
    },
  })
  if (!row || row.uploaderId !== uploaderId) return false
  if (row.participantUserIds.length > 0) return false
  if (!row.bound) return true
  return !row.circleId && !row.chatConversationId
}

export async function isPrivateConversationUpload(
  assetPath: string,
  tx: { upload: { findUnique: typeof prisma.upload.findUnique } }
): Promise<boolean> {
  const row = await tx.upload.findUnique({
    where: { assetKey: uploadAssetKey(assetPath) },
    select: { chatConversationId: true, participantUserIds: true },
  })
  return !!row && (!!row.chatConversationId || row.participantUserIds.length > 0)
}

// Gives a file the server wrote itself (a cross-posted linked-album asset
// copied by services/media/copyAsset.ts) an already-bound row scoped to the
// groups it was copied for, so it doesn't take the no-row legacy path.
export async function recordServerCopy(assetPath: string, uploaderId: string, groupIds: string[]): Promise<void> {
  const assetKey = uploadAssetKey(assetPath)
  await prisma.upload.upsert({
    where: { assetKey },
    create: { assetKey, uploaderId, ...scopeData({ groupIds }) },
    update: {},
  })
  invalidateUploadCache([assetKey])
}

// Is this upload a fresh, never-attached file that `userId` uploaded
// themselves? A Story requires exactly that (see routes/stories.ts): its
// photo is deleted from disk when the story expires, so it must never be a
// file some other post, comment or person also points at.
export async function isUnboundUploadOwnedBy(assetPath: string, userId: string): Promise<boolean> {
  const row = await prisma.upload.findUnique({
    where: { assetKey: uploadAssetKey(assetPath) },
    select: { uploaderId: true, bound: true },
  })
  return !!row && row.uploaderId === userId && !row.bound
}

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
// Every extension routes/uploads.ts can have written an original under.
export const ORIGINAL_EXTENSIONS = [
  '.jpg',
  '.jpeg',
  '.png',
  '.gif',
  '.webp',
  '.heic',
  '.heif',
  '.mp4',
  '.mov',
  '.m4v',
  '.webm',
]

// Permanently removes every file one upload produced — the served copy, its
// -thumbnail.jpg, the never-served original, and any cached HEIC rendition
// under derived/ — plus its Upload row. Used only for story media, whose
// uploads are exclusive to the story (see isUnboundUploadOwnedBy above).
// Missing files are fine (a thumbnail that never generated, an original that
// was already a .jpg), so each unlink is best-effort.
export async function deleteUploadFiles(assetPath: string): Promise<void> {
  const assetKey = uploadAssetKey(assetPath)
  // The path was validated against UPLOAD_PATH_REGEX on the way in, but this
  // helper builds filesystem paths from it — refuse anything that isn't a
  // bare uuid rather than trust every future caller.
  if (!UUID_REGEX.test(assetKey)) return

  const livePhoto = await prisma.upload.findUnique({ where: { assetKey }, include: { motionUpload: true } })
  if (livePhoto?.motionUpload?.mediaUrl) await deleteUploadFiles(livePhoto.motionUpload.mediaUrl)
  const served = path.basename(assetPath)
  const candidates = [
    ...(livePhoto?.sourceFilename ? [uploadSourceKey(livePhoto.sourceFilename)] : []),
    served,
    `${assetKey}-thumbnail.jpg`,
    ...ORIGINAL_EXTENSIONS.map((ext) => `originals/${assetKey}${ext}`),
    path.posix.join(DERIVED_DIR_NAME, `${assetKey}.jpg`),
    path.posix.join(DERIVED_DIR_NAME, `${assetKey}-thumbnail.jpg`),
  ]
  await withStorageKeys([...candidates, uploadLifecycleKey(assetKey)], async (tx) => {
    const { primary, fallback } = getStorageConfiguration()
    for (const key of new Set(candidates)) {
      await fallback?.backend.delete(key)
      await primary.backend.delete(key)
      await tx.storageMigrationItem.updateMany({ where: { key }, data: { status: 'deleted', error: null } })
    }
    await tx.upload.deleteMany({ where: { assetKey } })
  })

  invalidateUploadCache([assetKey])
}

// Atomically binds one fresh upload to `scope` on behalf of its uploader,
// reporting whether it did. Unlike bindAssetsToScope (which silently leaves
// an already-bound or someone else's upload alone), a caller that needs the
// upload to be exclusively its own — a Story, whose photo is deleted from
// disk when it expires — uses this inside its transaction, so two concurrent
// requests can't both claim the same file.
export async function claimUnboundUpload(
  assetPath: string,
  uploaderId: string,
  scope: UploadScope,
  tx: { upload: { updateMany: typeof prisma.upload.updateMany } } = prisma
): Promise<boolean> {
  const assetKey = uploadAssetKey(assetPath)
  const { count } = await tx.upload.updateMany({
    where: { assetKey, uploaderId, bound: false },
    data: scopeData(scope),
  })
  invalidateUploadCache([assetKey])
  if (count === 1) {
    const photo = await prisma.upload.findUnique({ where: { assetKey }, select: { motionAssetKey: true } })
    if (photo?.motionAssetKey) {
      await tx.upload.updateMany({
        where: { assetKey: photo.motionAssetKey, uploaderId, bound: false },
        data: scopeData(scope),
      })
      invalidateUploadCache([photo.motionAssetKey])
    }
  }
  return count === 1
}
