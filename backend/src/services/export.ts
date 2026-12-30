// Admin-only full backup ("Famlin backup", issue #461): everything a family
// needs to come back on a new server — users (with their password hashes),
// groups/membership, circles and their members, posts (with poll votes and
// other per-type interactions), gift list wishes and Secret Santa pairings,
// comments, reactions, favorites, chat messages and read positions, linked
// media albums and people mappings, the Upload access-index rows, server
// settings minus credentials, branding, and (optionally) the whole uploads
// directory — bundled as a single zip archive. The manual download
// (GET /api/admin/export) and the scheduled backups (services/backup/)
// produce this same format. services/import.ts is its inverse: restoring the
// archive into an empty instance (POST /api/auth/setup/restore).
//
// Circles, Upload rows, and MediaAlbumLink rows are part of the archive for
// correctness, not completeness: without Circle/CircleMember a restored
// circle-private post has no audience, without Upload its media reverts to
// "no row = readable by everyone", and without the album link every post
// embedding a /api/media/assets/<linkId>/... URL breaks for good. Links carry
// no credentials — the provider's connection details stay in `Setting`.
//
// Password hashes are in (format 2+) so members can sign in after a restore
// exactly as before: a backup file is therefore as sensitive as the database
// itself (docs/docs/security.md). `tokenVersion` is in so a restore can
// invalidate every session issued before it (see RESTORED_TOKEN_VERSION).
//
// Deliberately EXCLUDED, and why:
//  - Credential `Setting` rows (SECRET_SETTING_KEYS: OIDC client secret,
//    SMTP password, Immich API key): re-entered by an admin after a restore,
//    so a backup file never carries a working third-party credential.
//  - `Invite`: a live, unexpired invite token grants access to the server;
//    exporting it would hand out a working credential.
//  - `ApiToken`: a token revoked after a leak must not come back through a
//    restore; members create new ones.
//  - `ThemeCatalog.token`: a catalog's read-only GitHub token is a credential,
//    re-entered after a restore (the catalog rows and installed themes
//    themselves are in, with their font files).
//  - `UserImmichConnection`: a member's own Immich API key; members connect
//    again after a restore. `UploadSource` rows (no key) are in, so the same
//    Immich user's shared media plays live again.
//  - `CalendarFeedToken`: same reasoning — a regenerated (or revoked)
//    calendar feed URL must not start working again after a restore.
//  - `Device`/`PushToken`: device diagnostics and push tokens are
//    operational state that the apps re-register on their own.
//  - `DiagnosticReport`: performance reports members sent to the admin —
//    short-lived support data (pruned after 30 days), not family content.
//  - `Notification`/`PushDeliveryLog`: internal delivery/telemetry history,
//    not something a family needs in a portable export.
//  - Live (unpinned) stories, story views and private story replies: a live
//    story is about to be deleted anyway, and replies are private between a
//    viewer and the author. Only pinned stories (Highlights) and their
//    reactions are family content worth backing up — and a live story's
//    photo is filtered out of the uploads/ directory below for the same
//    reason.
//
// new ZipArchive({ store: true }) uses store (no deflate) rather than
// compression: most of the archive's bytes are already-compressed photos/
// videos in uploads/, so compression buys little, and store mode keeps the
// stream fast and the resulting file trivially predictable in tests.
import { ZipArchive, type Archiver } from 'archiver'
import fs from 'fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import { prisma } from '../db.js'
import { uploadsDir } from '../config.js'
import { uploadAssetKey } from './uploads.js'
import { BRANDING_SETTING_KEYS } from './branding/index.js'
import { RESTORABLE_SETTING_KEYS } from './settings.js'
import pkg from '../../package.json' with { type: 'json' }
import { getStorage } from './storage/registry.js'
import { appendStoredObject } from './storage/archive.js'
import path from 'node:path'

// Format history: 1 (no `format` field) = the original export, without
// credentials or settings; 2 = adds password hashes, tokenVersion, settings
// and `mediaLocation`.
export const BACKUP_FORMAT = 2

// Where the restore finds the media of an archive built without them:
// 'storage' = still in the server's media storage (S3, or a manual
// export of a server whose uploads volume survives), 'mirror' = in the
// backups volume's incremental mirror (scheduled backups).
export type MediaLocation = 'archive' | 'storage' | 'mirror'

// This function does NOT call archive.finalize() — the caller (the export
// route) owns finalizing once it has attached the archive to the response
// stream, so headers can be sent before/while archiver produces bytes.
// `onError` is attached as soon as the archive exists: a media entry can fail
// (and fail the archive) while the rest is still being built.
// Rows read per query while spooling a table. Bounds the export's memory to
// one batch of one table, whatever the size of the family's history.
const EXPORT_BATCH_SIZE = 1000
// Upper bound on the snapshot transaction. Reading even a very large database
// in batches takes minutes at most; the media that makes an export slow is
// streamed after the transaction has ended.
const EXPORT_SNAPSHOT_TIMEOUT_MS = 30 * 60_000

type PageArgs = { take: number; orderBy: { id: 'asc' }; cursor?: { id: string }; skip?: number }
// UploadSource is keyed on the upload, not on an `id`.
type UserIdPageArgs = { take: number; orderBy: { userId: 'asc' }; cursor?: { userId: string }; skip?: number }
type AssetKeyPageArgs = { take: number; orderBy: { assetKey: 'asc' }; cursor?: { assetKey: string }; skip?: number }

// Writes one table to `file` as a JSON array, a batch at a time, and returns
// how many rows the table holds (`keep` filters what is written, not what is
// counted). Paging by id inside the caller's REPEATABLE READ transaction, so
// every page sees the same snapshot.
async function spoolTable<T extends { id: string }>(
  file: string,
  fetchPage: (args: PageArgs) => Promise<T[]>,
  keep?: (row: T) => boolean
): Promise<number> {
  const handle = await fsp.open(file, 'wx', 0o600)
  try {
    let total = 0
    let written = 0
    let cursor: string | undefined
    await handle.write('[')
    for (;;) {
      const page = await fetchPage({
        take: EXPORT_BATCH_SIZE,
        orderBy: { id: 'asc' },
        ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
      })
      total += page.length
      const rows = keep ? page.filter(keep) : page
      if (rows.length) {
        const chunk = rows.map((row) => JSON.stringify(row)).join(',\n')
        await handle.write((written ? ',\n' : '\n') + chunk)
        written += rows.length
      }
      if (page.length < EXPORT_BATCH_SIZE) break
      cursor = page[page.length - 1].id
    }
    await handle.write(written ? '\n]' : ']')
    return total
  } finally {
    await handle.close()
  }
}

export async function buildExportArchive(
  includeMedia: boolean,
  onError: (err: Error) => void,
  // `trigger`: what made a scheduled-job archive ('scheduled', 'manual', 'safety').
  options: { mediaLocation?: Exclude<MediaLocation, 'archive'>; trigger?: string } = {}
): Promise<Archiver> {
  // The data files are spooled to a private scratch directory first and added
  // to the archive from disk: a table is never held in memory whole, and the
  // database is read in ONE snapshot (REPEATABLE READ) so a row can't
  // reference something deleted between two queries, which would make the
  // archive unrestorable. The transaction ends before any media is streamed.
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), 'famlin-export-'))
  let scratchRemoved = false
  const removeScratch = () => {
    if (scratchRemoved) return
    scratchRemoved = true
    fsp.rm(scratch, { recursive: true, force: true }).catch(() => {})
  }
  try {
    return await buildFromSnapshot(scratch, removeScratch, includeMedia, onError, options)
  } catch (err) {
    removeScratch()
    throw err
  }
}

async function buildFromSnapshot(
  scratch: string,
  removeScratch: () => void,
  includeMedia: boolean,
  onError: (err: Error) => void,
  options: { mediaLocation?: Exclude<MediaLocation, 'archive'>; trigger?: string }
): Promise<Archiver> {
  // Archive entry name -> scratch file, in the order they go into the zip.
  const dataFiles: { name: string; file: string }[] = []
  const counts: Record<string, number> = {}
  let liveOnlyKeys = new Set<string>()

  await prisma.$transaction(
    async (tx) => {
      const table = async <T extends { id: string }>(
        countKey: string,
        name: string,
        fetchPage: (args: PageArgs) => Promise<T[]>,
        keep?: (row: T) => boolean
      ) => {
        const file = path.join(scratch, name)
        counts[countKey] = await spoolTable(file, fetchPage, keep)
        dataFiles.push({ name: `data/${name}`, file })
      }
      const small = async (countKey: string, name: string, rows: unknown[]) => {
        const file = path.join(scratch, name)
        await fsp.writeFile(file, JSON.stringify(rows, null, 2), { mode: 0o600, flag: 'wx' })
        counts[countKey] = rows.length
        dataFiles.push({ name: `data/${name}`, file })
      }

      await table('users', 'users.json', (page) =>
        tx.user.findMany({
          ...page,
          select: {
            id: true,
            email: true,
            name: true,
            avatarUrl: true,
            passwordHash: true,
            tokenVersion: true,
            isAdmin: true,
            createdAt: true,
            emailOnNewPost: true,
            emailOnNewComment: true,
            emailOnNewLike: true,
            pushOnNewPost: true,
            pushOnNewComment: true,
            pushOnNewLike: true,
            pushOnChitchat: true,
            pushOnStory: true,
            pushOnGiftList: true,
            uiTheme: true,
            ntfyTopic: true,
            language: true,
          },
        })
      )
      await table('groups', 'groups.json', (page) => tx.group.findMany({ ...page, include: { members: true } }))
      await table('circles', 'circles.json', (page) => tx.circle.findMany({ ...page, include: { members: true } }))
      await table('posts', 'posts.json', (page) => tx.post.findMany(page))
      await table('postInteractions', 'post-interactions.json', (page) => tx.postInteraction.findMany(page))
      await table('comments', 'comments.json', (page) => tx.comment.findMany(page))
      await table('reactions', 'reactions.json', (page) => tx.like.findMany(page))
      await table('favorites', 'favorites.json', (page) => tx.favorite.findMany(page))
      await table('chatConversations', 'chat-conversations.json', (page) => tx.chatConversation.findMany(page))
      await table('chatConversationParticipants', 'chat-conversation-participants.json', (page) =>
        tx.chatConversationParticipant.findMany(page)
      )
      await table('chatMessages', 'chat-messages.json', (page) => tx.chatMessage.findMany(page))
      await table('chatReads', 'chat-reads.json', (page) => tx.chatRead.findMany(page))
      await table('mediaAlbumLinks', 'media-album-links.json', (page) => tx.mediaAlbumLink.findMany(page))
      await table('mediaPersonLinks', 'media-person-links.json', (page) => tx.mediaPersonLink.findMany(page))

      // Highlights only; a live story is about to be deleted anyway.
      const highlights = await tx.story.findMany({
        where: { pinnedAt: { not: null } },
        orderBy: { id: 'asc' },
        select: {
          id: true,
          authorId: true,
          groupId: true,
          circleId: true,
          crossStoryId: true,
          imageUrl: true,
          createdAt: true,
          expiresAt: true,
          pinnedAt: true,
          reactions: { select: { id: true, userId: true, type: true, createdAt: true } },
        },
      })
      await small('highlights', 'highlights.json', highlights)

      // Per-family branding is family identity, not server config: its Setting
      // rows travel with the archive (the logo files ride along in
      // uploads/branding/ below). Every other Setting row stays excluded.
      await small(
        'branding',
        'branding.json',
        await tx.setting.findMany({
          where: { key: { in: [...BRANDING_SETTING_KEYS] } },
          select: { key: true, value: true },
        })
      )
      // Server settings minus credentials (RESTORABLE_SETTING_KEYS). Only rows
      // an admin actually saved: an unset one keeps following the default.
      await small(
        'settings',
        'settings.json',
        await tx.setting.findMany({
          where: { key: { in: [...RESTORABLE_SETTING_KEYS] } },
          select: { key: true, value: true },
          orderBy: { key: 'asc' },
        })
      )
      await table('giftListGuests', 'gift-list-guests.json', (page) => tx.giftListGuest.findMany(page))
      await table('giftListItems', 'gift-list-items.json', (page) => tx.giftListItem.findMany(page))
      // Secret Santa pairings: a backup must restore a gift list exactly, so
      // they're in the archive — the one place the full set leaves the
      // database (an admin-only download, never a member-facing response).
      await table('giftDrawAssignments', 'gift-draw-assignments.json', (page) => tx.giftDrawAssignment.findMany(page))
      await table('wikiPages', 'wiki-pages.json', (page) => tx.wikiPage.findMany(page))
      // The upload mirror's per-family config and per-upload state (issue
      // #420): restoring the "Famlin added this" flags keeps a restored
      // server from ever removing album assets it didn't put there.
      await table('mediaMirrorTargets', 'media-mirror-targets.json', (page) => tx.mediaMirrorTarget.findMany(page))
      await table('mediaMirrors', 'media-mirrors.json', (page) => tx.mediaMirror.findMany(page))
      // Theme catalogs (issue #542): the followed repos WITHOUT their token (a
      // credential, re-entered after a restore) and the installed themes; their
      // font files ride along in uploads/themes/ below.
      await table('themeCatalogs', 'theme-catalogs.json', (page) =>
        tx.themeCatalog.findMany({ ...page, omit: { token: true } })
      )
      await table('installedThemes', 'installed-themes.json', (page) => tx.installedTheme.findMany(page))

      // A live story's photo shares the uploads/ directory with everything
      // else, so skip every rendition of it (served copy, thumbnail, original,
      // derived) by asset key — and its Upload row, so a restore doesn't
      // recreate an authorization row for a file that isn't in the archive. A
      // cross-post sibling that is pinned keeps the file in. A live photo's
      // motion clip follows its still.
      const liveStories = await tx.story.findMany({ where: { pinnedAt: null }, select: { imageUrl: true } })
      const pinnedKeys = new Set(highlights.map((s) => uploadAssetKey(s.imageUrl)))
      const storyKeys = [...new Set([...pinnedKeys, ...liveStories.map((s) => uploadAssetKey(s.imageUrl))])]
      const motion = storyKeys.length
        ? await tx.upload.findMany({
            where: { assetKey: { in: storyKeys }, motionAssetKey: { not: null } },
            select: { assetKey: true, motionAssetKey: true },
          })
        : []
      for (const upload of motion)
        if (pinnedKeys.has(upload.assetKey) && upload.motionAssetKey) pinnedKeys.add(upload.motionAssetKey)
      liveOnlyKeys = new Set(liveStories.map((s) => uploadAssetKey(s.imageUrl)).filter((key) => !pinnedKeys.has(key)))
      for (const upload of motion)
        if (liveOnlyKeys.has(upload.assetKey) && upload.motionAssetKey && !pinnedKeys.has(upload.motionAssetKey))
          liveOnlyKeys.add(upload.motionAssetKey)
      await table(
        'uploads',
        'uploads.json',
        (page) => tx.upload.findMany(page),
        (upload) => !liveOnlyKeys.has(upload.assetKey)
      )
      // Which uploads came from a member's own Immich (issue #660), never the
      // connections or their keys.
      await table(
        'uploadSources',
        'upload-sources.json',
        async ({ cursor, ...page }) => {
          const args: AssetKeyPageArgs = {
            ...page,
            orderBy: { assetKey: 'asc' },
            ...(cursor ? { cursor: { assetKey: cursor.id } } : {}),
          }
          return (await tx.uploadSource.findMany(args)).map((source) => ({ id: source.assetKey, ...source }))
        },
        (source) => !liveOnlyKeys.has(source.assetKey)
      )
      // Two-step verification that is switched on (never an unfinished
      // setup), so a restore doesn't quietly leave accounts with a password
      // alone. The secret stays encrypted with the JWT_SECRET-derived key: on
      // a server with another secret the authenticator codes stop working and
      // the member uses a recovery code or asks an admin to reset it.
      await table('userTwoFactors', 'user-two-factor.json', async ({ cursor, ...page }) => {
        const args: UserIdPageArgs = {
          ...page,
          orderBy: { userId: 'asc' },
          ...(cursor ? { cursor: { userId: cursor.id } } : {}),
        }
        const rows = await tx.userTwoFactor.findMany({ ...args, where: { enabledAt: { not: null } } })
        return rows.map((row) => ({ id: row.userId, ...row }))
      })
      // Passkeys: public keys only, nothing secret. Restored with the
      // passwords, they keep working as long as the server keeps its address.
      await table('passkeys', 'passkeys.json', (page) => tx.passkey.findMany(page))
    },
    { isolationLevel: 'RepeatableRead', maxWait: 30_000, timeout: EXPORT_SNAPSHOT_TIMEOUT_MS }
  )

  const archive: Archiver = new ZipArchive({ store: true })
  archive.on('error', onError)
  // The scratch files hold password hashes: gone as soon as the archive has
  // been read, failed or been abandoned (abort() destroys the stream).
  archive.on('end', removeScratch)
  archive.on('close', removeScratch)
  archive.on('error', removeScratch)
  // abort() on an archive nobody reads emits none of those.
  const abort = archive.abort.bind(archive)
  archive.abort = () => {
    removeScratch()
    return abort()
  }

  const requiredMedia: { key: string; size: number }[] = []

  const manifest = {
    format: BACKUP_FORMAT,
    // The users file carries password hashes: no admin account needs to be
    // created on restore.
    credentials: true,
    ...(options.trigger ? { trigger: options.trigger } : {}),
    includeMedia,
    mediaLocation: (includeMedia ? 'archive' : (options.mediaLocation ?? 'storage')) satisfies MediaLocation,
    requiredMedia,
    exportedAt: new Date().toISOString(),
    serverVersion: pkg.version,
    counts,
  }

  for (const { name, file } of dataFiles) archive.file(file, { name })

  for await (const object of getStorage().list()) {
    if (archive.destroyed) break
    if (liveOnlyKeys.has(uploadAssetKey(object.key))) continue
    requiredMedia.push({ key: object.key, size: object.size })
    if (includeMedia) appendStoredObject(archive, object.key)
  }
  const brandingDir = path.join(uploadsDir, 'branding')
  if (fs.existsSync(brandingDir)) archive.directory(brandingDir, 'uploads/branding')
  // Installed themes' font files (small; always in the archive, like branding).
  const themesDir = path.join(uploadsDir, 'themes')
  if (fs.existsSync(themesDir))
    archive.directory(themesDir, 'uploads/themes', (entry) =>
      // Catalog screenshots are re-fetched on refresh, never exported.
      entry.name.split(/[\\/]/)[0] === '_catalogs' ? false : entry
    )
  archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' })

  return archive
}
