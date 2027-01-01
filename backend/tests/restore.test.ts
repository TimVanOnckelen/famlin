import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { ZipArchive } from '../src/services/zipArchive.js'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { prisma } from '../src/db.js'
import { uploadsDir } from '../src/config.js'
import os from 'os'
import { ARCHIVE_ROW_SCHEMAS, RESTORED_TOKEN_VERSION, isNewerVersion, restoreArchive } from '../src/services/import.js'
import { unexercisedColumns } from './backupCoverage.js'
import pkg from '../package.json' with { type: 'json' }
import {
  buildTestApp,
  createUser,
  createGroupWithMember,
  addMember,
  createPost,
  createComment,
  authHeader,
} from './helpers.js'

// Inspect restored queue state before a worker can claim it.
vi.mock('../src/services/uploadProcessing.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/uploadProcessing.js')>()),
  startUploadWorker: () => async () => {},
}))

async function truncateAll() {
  const tables = await prisma.$queryRaw<{ tablename: string }[]>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename != '_prisma_migrations'
  `
  const names = tables.map((t) => `"${t.tablename}"`).join(', ')
  await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${names} RESTART IDENTITY CASCADE`)
}

function multipartBody(fields: Record<string, string>, archive?: Buffer) {
  const boundary = `----famlin${crypto.randomUUID()}`
  const chunks: Buffer[] = []
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`))
  }
  if (archive) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="archive"; filename="backup.zip"\r\nContent-Type: application/zip\r\n\r\n`
      ),
      archive,
      Buffer.from('\r\n')
    )
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return { payload: Buffer.concat(chunks), headers: { 'content-type': `multipart/form-data; boundary=${boundary}` } }
}

async function zipOf(entries: Record<string, string>): Promise<Buffer> {
  const archive = new ZipArchive()
  const chunks: Buffer[] = []
  archive.on('data', (c: Buffer) => chunks.push(c))
  const done = new Promise<void>((resolve, reject) => {
    archive.on('end', () => resolve())
    archive.on('error', reject)
  })
  for (const [name, content] of Object.entries(entries)) archive.append(content, { name })
  await archive.finalize()
  await done
  return Buffer.concat(chunks)
}

const adminFields = { email: 'restorer@example.com', name: 'Restorer', password: 'restored-password-1' }

describe('POST /api/auth/setup/restore', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await truncateAll()
  })

  // The route is rate-limited per IP (5 per 15 minutes); give each call its
  // own address so the suite never trips it.
  let calls = 0
  function restore(fields: Record<string, string>, archive?: Buffer) {
    const { payload, headers } = multipartBody(fields, archive)
    calls += 1
    return app.inject({
      method: 'POST',
      url: '/api/auth/setup/restore',
      payload,
      headers,
      remoteAddress: `10.0.0.${calls}`,
    })
  }

  it('round-trips an export: seed, export, wipe, restore, compare', async () => {
    // --- seed ---------------------------------------------------------
    const admin = await createUser({
      isAdmin: true,
      email: 'admin@example.com',
      name: 'Admin',
      password: 'old-password-1',
    })
    const member = await createUser({ email: 'member@example.com', name: 'Member', password: 'member-password' })
    const group = await createGroupWithMember(admin)
    await addMember(group.id, member.id)
    // Family-admin role (issue #514) must survive the round trip.
    await prisma.groupMember.update({
      where: { groupId_userId: { groupId: group.id, userId: member.id } },
      data: { role: 'ADMIN' },
    })
    await prisma.group.update({
      where: { id: group.id },
      data: { chitchatEnabled: true, allowedPostTypes: ['UPDATE', 'POLL'] },
    })

    const circle = await prisma.circle.create({
      data: {
        groupId: group.id,
        name: 'Grandparents',
        createdById: admin.id,
        members: { create: [{ userId: admin.id }] },
      },
    })

    const assetKey = crypto.randomUUID()
    const assetPath = `/uploads/${assetKey}.jpg`
    fs.mkdirSync(uploadsDir, { recursive: true })
    fs.writeFileSync(path.join(uploadsDir, `${assetKey}.jpg`), 'fake-jpeg-bytes')
    fs.mkdirSync(path.join(uploadsDir, 'originals'), { recursive: true })
    fs.writeFileSync(path.join(uploadsDir, 'originals', `${assetKey}.png`), 'fake-original-bytes')
    const motionKey = crypto.randomUUID()
    const sessionId = crypto.randomUUID()
    await prisma.upload.create({
      data: {
        assetKey,
        uploaderId: admin.id,
        circleId: circle.id,
        bound: true,
        mediaKind: 'livePhoto',
        mediaUrl: assetPath,
        thumbnailUrl: `/uploads/${assetKey}-thumbnail.jpg`,
        sourceFilename: `${assetKey}.png`,
        livePhotoIdentifier: 'live-photo-id',
        uploadSessionId: sessionId,
      },
    })
    await prisma.upload.create({
      data: {
        assetKey: motionKey,
        uploaderId: admin.id,
        circleId: circle.id,
        bound: true,
        mediaKind: 'video',
        mediaUrl: `/uploads/${motionKey}.mp4`,
        sourceFilename: `${motionKey}/IMG_001.MOV`,
        livePhotoIdentifier: 'live-photo-id',
        uploadSessionId: sessionId,
      },
    })
    await prisma.upload.update({ where: { assetKey }, data: { motionAssetKey: motionKey } })
    const pendingKeys: string[] = []
    for (const processingStatus of ['queued', 'processing']) {
      const key = crypto.randomUUID()
      pendingKeys.push(key)
      fs.mkdirSync(path.join(uploadsDir, 'originals', key), { recursive: true })
      fs.writeFileSync(path.join(uploadsDir, 'originals', key, 'photo.jpg'), 'pending-source')
      await prisma.upload.create({
        data: {
          assetKey: key,
          uploaderId: admin.id,
          processingStatus,
          sourceFilename: `${key}/photo.jpg`,
          mediaUrl: `/uploads/${key}.jpg`,
          processingStartedAt: new Date(),
          processingError: 'interrupted',
        },
      })
    }

    const circlePost = await prisma.post.create({
      data: {
        groupId: group.id,
        authorId: admin.id,
        circleId: circle.id,
        content: 'Circle only',
        uploadedAssetUrls: [assetPath],
      },
    })
    const poll = await prisma.post.create({
      data: {
        groupId: group.id,
        authorId: member.id,
        type: 'POLL',
        content: 'Pizza?',
        typeData: {
          options: [
            { id: 'a', text: 'Yes' },
            { id: 'b', text: 'No' },
          ],
          closesAt: null,
        },
        uploadedAssetUrls: [],
      },
    })
    await prisma.postInteraction.create({
      data: { postId: poll.id, userId: admin.id, key: 'vote', value: { optionId: 'a' } },
    })
    const plain = await createPost({ groupId: group.id, authorId: member.id, content: 'Hello' })

    const parent = await createComment({ postId: plain.id, authorId: admin.id, content: 'Parent' })
    const reply = await createComment({ postId: plain.id, authorId: member.id, content: 'Reply', parentId: parent.id })
    await prisma.comment.update({ where: { id: reply.id }, data: { metadata: { kind: 'test' } } })
    await prisma.like.create({ data: { postId: plain.id, userId: admin.id, type: 'LOVE' } })
    await prisma.like.create({ data: { commentId: parent.id, userId: member.id } })
    await prisma.favorite.create({ data: { postId: plain.id, userId: admin.id } })

    const chatConversation = await prisma.chatConversation.create({ data: { kind: 'FAMILY', groupId: group.id } })
    const msg = await prisma.chatMessage.create({
      data: { conversationId: chatConversation.id, groupId: group.id, authorId: admin.id, content: 'Hi' },
    })
    await prisma.chatMessage.create({
      data: {
        conversationId: chatConversation.id,
        groupId: group.id,
        authorId: member.id,
        content: 'Hey',
        replyToMessageId: msg.id,
      },
    })
    await prisma.chatMessage.create({
      data: {
        conversationId: chatConversation.id,
        groupId: group.id,
        authorId: member.id,
        kind: 'SYSTEM_MILESTONE',
        refPostId: plain.id,
      },
    })
    await prisma.chatRead.create({
      data: { conversationId: chatConversation.id, groupId: group.id, userId: admin.id },
    })
    const privateConversation = await prisma.chatConversation.create({
      data: {
        kind: 'PRIVATE',
        participantKey: [admin.id, member.id].sort().join(':'),
        createdById: admin.id,
        participants: { create: [{ userId: admin.id }, { userId: member.id }] },
      },
    })
    await prisma.chatMessage.create({
      data: {
        conversationId: privateConversation.id,
        authorId: admin.id,
        kind: 'USER',
        content: 'opaque encrypted placeholder',
        encryption: 'future-cipher',
        encryptedPayload: { ciphertext: 'preserve-this' },
      },
    })
    await prisma.chatRead.create({
      data: { conversationId: privateConversation.id, userId: member.id },
    })
    await prisma.mediaAlbumLink.create({
      data: {
        groupId: group.id,
        provider: 'local',
        externalAlbumId: 'summer',
        albumName: 'Summer',
        newAssetMode: 'MANUAL',
      },
    })
    await prisma.mediaPersonLink.create({
      data: { provider: 'immich', externalPersonId: 'p1', label: 'Grandma', userId: member.id },
    })
    const mirrorAlbumId = '11111111-2222-4333-8444-555555555555'
    await prisma.mediaMirrorTarget.create({
      data: {
        groupId: group.id,
        externalAlbumId: mirrorAlbumId,
        albumName: 'Famlin – Family',
        mirrorSince: new Date('2026-01-01T00:00:00Z'),
      },
    })
    await prisma.mediaMirror.create({
      data: {
        provider: 'immich',
        externalAlbumId: mirrorAlbumId,
        assetKey: '99999999-2222-4333-8444-555555555555',
        externalAssetId: 'immich-asset-1',
        addedByFamlin: true,
        status: 'mirrored',
      },
    })

    // A gift list: hidden circle, a wish, and a (two-person, test-only) draw.
    const giftCircle = await prisma.circle.create({
      data: {
        groupId: group.id,
        kind: 'GIFT_LIST',
        name: 'Xmas',
        members: { create: [{ userId: admin.id }, { userId: member.id }] },
      },
    })
    const giftList = await prisma.post.create({
      data: {
        groupId: group.id,
        authorId: admin.id,
        circleId: giftCircle.id,
        type: 'GIFT_LIST',
        typeData: { title: 'Xmas', occasionDate: null, drawEnabled: true, budget: null, exclusions: [], drawnAt: null },
        uploadedAssetUrls: [],
      },
    })
    await prisma.giftListItem.create({
      data: { postId: giftList.id, ownerId: member.id, title: 'Scarf', url: 'https://example.com', position: 0 },
    })
    const guest = await prisma.giftListGuest.create({
      data: { postId: giftList.id, name: 'Little one', managedById: member.id },
    })
    await prisma.giftListItem.create({
      data: { postId: giftList.id, ownerId: member.id, guestId: guest.id, title: 'Blocks', position: 0 },
    })
    await prisma.giftDrawAssignment.createMany({
      data: [
        { postId: giftList.id, giverId: admin.id, recipientId: member.id },
        { postId: giftList.id, giverId: member.id, recipientId: admin.id },
      ],
    })
    await prisma.user.update({ where: { id: member.id }, data: { pushOnGiftList: false } })

    // Family Wiki: a locked family page and a circle-private one.
    await prisma.wikiPage.create({
      data: {
        groupId: group.id,
        title: 'Holiday house',
        emoji: '🏠',
        category: 'Practical',
        content: '## Wi-Fi\nfamlin-guest',
        locked: true,
        createdById: admin.id,
        updatedById: member.id,
      },
    })
    await prisma.wikiPage.create({
      data: { groupId: group.id, circleId: circle.id, title: 'Surprise party', createdById: member.id },
    })

    // Stories: a pinned Highlight (restored, with its reaction) and a live
    // story (deliberately not exported — nor are views or private replies).
    await prisma.group.update({ where: { id: group.id }, data: { storiesEnabled: false } })
    await prisma.user.update({
      where: { id: member.id },
      data: { pushOnStory: true, uiTheme: 'famlin', ntfyTopic: 'famlin-restore', language: 'nl' },
    })
    const highlightKey = crypto.randomUUID()
    const liveKey = crypto.randomUUID()
    fs.writeFileSync(path.join(uploadsDir, `${highlightKey}.jpg`), 'highlight-bytes')
    fs.writeFileSync(path.join(uploadsDir, `${liveKey}.jpg`), 'live-bytes')
    await prisma.upload.create({
      data: { assetKey: highlightKey, uploaderId: admin.id, bound: true, groupIds: [group.id] },
    })
    await prisma.upload.create({ data: { assetKey: liveKey, uploaderId: member.id, bound: true } })
    // Two-step verification that is switched on travels with the passwords.
    await prisma.userTwoFactor.create({
      data: {
        userId: member.id,
        secret: 'v1.sealed-secret',
        enabledAt: new Date('2026-07-03T10:00:00Z'),
        recoveryCodes: ['hash-1', 'hash-2'],
        lastUsedStep: 59000000,
        failedAttempts: 2,
        lockedUntil: new Date('2026-07-03T10:15:00Z'),
      },
    })
    await prisma.passkey.create({
      data: {
        userId: member.id,
        credentialId: 'credential-1',
        publicKey: 'cHVibGljLWtleQ',
        counter: 7,
        transports: ['internal', 'hybrid'],
        backedUp: true,
        rpId: 'famlin.example.com',
        name: 'Phone',
        lastUsedAt: new Date('2026-07-04T10:00:00Z'),
      },
    })
    // A photo shared from a member's own Immich (issue #660).
    await prisma.uploadSource.create({
      data: {
        assetKey: highlightKey,
        ownerId: admin.id,
        immichUserId: crypto.randomUUID(),
        assetId: crypto.randomUUID(),
        keptAt: new Date('2026-07-02T10:00:00Z'),
        keepError: 'copyFailed',
      },
    })
    const createdAt = new Date('2026-07-01T10:00:00Z')
    const highlight = await prisma.story.create({
      data: {
        authorId: admin.id,
        groupId: group.id,
        imageUrl: `/uploads/${highlightKey}.jpg`,
        createdAt,
        expiresAt: new Date(createdAt.getTime() + 24 * 60 * 60 * 1000),
        pinnedAt: new Date('2026-07-01T11:00:00Z'),
      },
    })
    await prisma.storyReaction.create({ data: { storyId: highlight.id, userId: member.id, type: 'WOW' } })
    await prisma.storyView.create({ data: { storyId: highlight.id, userId: member.id } })
    await prisma.storyReply.create({ data: { storyId: highlight.id, fromUserId: member.id, content: 'private' } })
    await prisma.story.create({
      data: {
        authorId: member.id,
        groupId: group.id,
        imageUrl: `/uploads/${liveKey}.jpg`,
        expiresAt: new Date(Date.now() + 60 * 60 * 1000),
      },
    })

    // Branding travels with the family's content; other server config doesn't.
    await prisma.setting.createMany({
      data: [
        { key: 'brandPreset', value: 'plum' },
        { key: 'brandName', value: 'The Janssens' },
        { key: 'brandLogo', value: '0123456789abcdef' },
        { key: 'smtpPass', value: 'secret' },
        { key: 'smtpHost', value: 'smtp.example.com' },
        { key: 'defaultLanguage', value: 'nl' },
        // Theme choice (issue #542) is server config that restores.
        { key: 'themesOffered', value: 'famlin' },
        { key: 'themeDefault', value: 'famlin' },
        // Map coordinate systems restore too.
        { key: 'mapProvider', value: 'custom' },
        { key: 'mapTileCoordinateSystem', value: 'gcj02' },
        { key: 'mapGeocodingCoordinateSystem', value: 'bd09' },
      ],
    })
    fs.mkdirSync(path.join(uploadsDir, 'branding'), { recursive: true })
    fs.writeFileSync(path.join(uploadsDir, 'branding', 'logo-0123456789abcdef.png'), 'logo-bytes')

    // Theme catalogs (issue #542): the catalog row (its token is a credential
    // and stays out) and the installed theme with its font file travel.
    const themeEntry = {
      id: 'sunset',
      version: '1.2.0',
      name: { en: 'Sunset' },
      description: { en: 'Warm evening colours.' },
      tags: ['modern'],
      style: 'social',
      hasDark: false,
      package: { asset: 'sunset-1.2.0.json', sha256: 'a'.repeat(64) },
      fonts: [{ asset: 'Sunset-Regular.woff2', sha256: 'b'.repeat(64) }],
    }
    const socialTheme = JSON.parse(
      fs.readFileSync(
        new URL('../../packages/design-tokens/tests/fixtures/themes/social.json', import.meta.url),
        'utf8'
      )
    )
    const catalog = await prisma.themeCatalog.create({
      data: {
        owner: 'acme',
        repo: 'themes',
        token: 'ghp_restoretoken1234567890',
        lastCheckedAt: new Date('2026-12-01T10:00:00Z'),
        latestRelease: 'v1.2.0',
        themes: [themeEntry],
      },
    })
    await prisma.installedTheme.create({
      data: {
        id: 'sunset',
        catalogId: catalog.id,
        version: '1.2.0',
        revision: 3,
        manifest: themeEntry,
        package: {
          ...socialTheme,
          id: 'sunset',
          fonts: [
            { family: 'Sun Set', weight: 400, style: 'normal', asset: 'Sunset-Regular.woff2', license: 'OFL-1.1' },
          ],
        },
        availableVersion: '1.3.0',
      },
    })
    fs.mkdirSync(path.join(uploadsDir, 'themes', 'sunset', '1.2.0'), { recursive: true })
    fs.writeFileSync(path.join(uploadsDir, 'themes', 'sunset', '1.2.0', 'Sunset-Regular.woff2'), 'wOF2-font-bytes')

    // Non-default values for every column the rows above leave at their
    // default, so the round trip proves each one comes back (see the
    // unexercisedColumns() check below).
    await prisma.user.update({
      where: { id: member.id },
      data: {
        avatarUrl: `/uploads/${assetKey}.jpg`,
        emailOnNewPost: false,
        emailOnNewComment: false,
        emailOnNewLike: false,
        pushOnNewPost: false,
        pushOnNewComment: false,
        pushOnNewLike: false,
        pushOnChitchat: false,
      },
    })
    await prisma.group.update({ where: { id: group.id }, data: { description: 'The whole family' } })
    await prisma.circle.update({
      where: { id: circle.id },
      data: { description: 'Opa and Oma', avatarUrl: `/uploads/${assetKey}.jpg` },
    })
    await prisma.post.update({
      where: { id: plain.id },
      data: {
        milestoneTag: 'first-steps',
        editedAt: new Date('2026-07-02T09:00:00Z'),
        latitude: 51.2194,
        longitude: 4.4025,
        locationName: 'Antwerp',
        crossPostId: crypto.randomUUID(),
        idempotencyKey: 'outbox-restore-123456',
        viaIntegration: true,
        viaIntegrationName: 'Family assistant',
      },
    })
    await prisma.comment.update({
      where: { id: parent.id },
      data: {
        editedAt: new Date('2026-07-02T09:30:00Z'),
        assetUrl: assetPath,
        viaIntegration: true,
        viaIntegrationName: 'Family assistant',
        attachmentUrl: `/uploads/${highlightKey}.jpg`,
        attachmentUrls: [`/uploads/${highlightKey}.jpg`],
      },
    })
    await prisma.chatConversation.update({ where: { id: privateConversation.id }, data: { title: 'Us two' } })
    await prisma.chatMessage.update({
      where: { id: msg.id },
      data: { attachmentUrl: `/uploads/${highlightKey}.jpg`, editedAt: new Date('2026-07-02T10:00:00Z') },
    })
    await prisma.mediaAlbumLink.updateMany({ data: { newAssetsCheckedAt: new Date('2026-07-03T00:00:00Z') } })
    await prisma.mediaMirrorTarget.updateMany({
      data: { enabled: false, lastSyncedAt: new Date('2026-07-03T01:00:00Z') },
    })
    await prisma.mediaMirror.updateMany({ data: { attempts: 2, lastError: 'immichUnreachable' } })
    await prisma.giftListItem.updateMany({
      where: { guestId: null },
      data: { note: 'Something warm', photoUrl: `/uploads/${highlightKey}.jpg` },
    })
    await prisma.story.update({
      where: { id: highlight.id },
      data: { circleId: circle.id, crossStoryId: crypto.randomUUID() },
    })
    await prisma.themeCatalog.update({ where: { id: catalog.id }, data: { lastError: 'catalogUnreachable' } })
    await prisma.upload.create({
      data: { assetKey: crypto.randomUUID(), uploaderId: admin.id, bound: true, serverWide: true },
    })
    await prisma.upload.create({
      data: {
        assetKey: crypto.randomUUID(),
        uploaderId: admin.id,
        bound: true,
        chatConversationId: privateConversation.id,
        participantUserIds: [admin.id, member.id],
      },
    })

    // --- snapshot + export --------------------------------------------
    const snapshot = async () => ({
      users: await prisma.user.findMany({
        orderBy: { id: 'asc' },
        omit: { passwordHash: true, tokenVersion: true },
      }),
      groups: await prisma.group.findMany({ orderBy: { id: 'asc' } }),
      groupMembers: await prisma.groupMember.findMany({ orderBy: { id: 'asc' } }),
      circles: await prisma.circle.findMany({ orderBy: { id: 'asc' } }),
      circleMembers: await prisma.circleMember.findMany({ orderBy: { id: 'asc' } }),
      posts: await prisma.post.findMany({ orderBy: { id: 'asc' } }),
      postInteractions: await prisma.postInteraction.findMany({ orderBy: { id: 'asc' } }),
      comments: await prisma.comment.findMany({ orderBy: { id: 'asc' } }),
      likes: await prisma.like.findMany({ orderBy: { id: 'asc' } }),
      favorites: await prisma.favorite.findMany({ orderBy: { id: 'asc' } }),
      chatConversations: await prisma.chatConversation.findMany({ orderBy: { id: 'asc' } }),
      chatConversationParticipants: await prisma.chatConversationParticipant.findMany({ orderBy: { id: 'asc' } }),
      chatMessages: await prisma.chatMessage.findMany({ orderBy: { id: 'asc' } }),
      chatReads: await prisma.chatRead.findMany({ orderBy: { id: 'asc' } }),
      mediaAlbumLinks: await prisma.mediaAlbumLink.findMany({ orderBy: { id: 'asc' } }),
      mediaPersonLinks: await prisma.mediaPersonLink.findMany({ orderBy: { id: 'asc' } }),
      // The live story's Upload row is left out of the export with its photo.
      uploads: await prisma.upload.findMany({ where: { assetKey: { not: liveKey } }, orderBy: { id: 'asc' } }),
      stories: await prisma.story.findMany({ where: { pinnedAt: { not: null } }, orderBy: { id: 'asc' } }),
      storyReactions: await prisma.storyReaction.findMany({ orderBy: { id: 'asc' } }),
      giftListGuests: await prisma.giftListGuest.findMany({ orderBy: { id: 'asc' } }),
      giftListItems: await prisma.giftListItem.findMany({ orderBy: { id: 'asc' } }),
      giftDrawAssignments: await prisma.giftDrawAssignment.findMany({ orderBy: { id: 'asc' } }),
      wikiPages: await prisma.wikiPage.findMany({ orderBy: { id: 'asc' } }),
      mediaMirrorTargets: await prisma.mediaMirrorTarget.findMany({ orderBy: { id: 'asc' } }),
      mediaMirrors: await prisma.mediaMirror.findMany({ orderBy: { id: 'asc' } }),
      themeCatalogs: await prisma.themeCatalog.findMany({ orderBy: { id: 'asc' }, omit: { token: true } }),
      installedThemes: await prisma.installedTheme.findMany({ orderBy: { id: 'asc' } }),
      uploadSources: await prisma.uploadSource.findMany({ orderBy: { assetKey: 'asc' } }),
      userTwoFactors: await prisma.userTwoFactor.findMany({ orderBy: { userId: 'asc' } }),
      passkeys: await prisma.passkey.findMany({ orderBy: { id: 'asc' } }),
      branding: await prisma.setting.findMany({
        where: { key: { startsWith: 'brand' } },
        orderBy: { key: 'asc' },
        select: { key: true, value: true },
      }),
    })
    const before = await snapshot()

    // Every restored column holds a non-default value somewhere in the seed,
    // so the equality check below would notice it being dropped on export or
    // restore (tests/backup-coverage.test.ts checks the tables themselves).
    const byTable: Record<string, Record<string, unknown>[]> = {
      User: before.users,
      Group: before.groups,
      GroupMember: before.groupMembers,
      Circle: before.circles,
      CircleMember: before.circleMembers,
      Post: before.posts,
      PostInteraction: before.postInteractions,
      Comment: before.comments,
      Like: before.likes,
      Favorite: before.favorites,
      ChatConversation: before.chatConversations,
      ChatConversationParticipant: before.chatConversationParticipants,
      ChatMessage: before.chatMessages,
      ChatRead: before.chatReads,
      MediaAlbumLink: before.mediaAlbumLinks,
      MediaPersonLink: before.mediaPersonLinks,
      Upload: before.uploads,
      Story: before.stories,
      StoryReaction: before.storyReactions,
      GiftListGuest: before.giftListGuests,
      GiftListItem: before.giftListItems,
      GiftDrawAssignment: before.giftDrawAssignments,
      WikiPage: before.wikiPages,
      MediaMirrorTarget: before.mediaMirrorTargets,
      MediaMirror: before.mediaMirrors,
      ThemeCatalog: before.themeCatalogs,
      InstalledTheme: before.installedThemes,
      UploadSource: before.uploadSources,
      UserTwoFactor: before.userTwoFactors,
      Passkey: before.passkeys,
    }
    expect(Object.keys(byTable).sort()).toEqual(
      Object.keys(ARCHIVE_ROW_SCHEMAS)
        .filter((t) => t !== 'Setting')
        .sort()
    )
    expect(
      await unexercisedColumns(byTable, {
        // Checked separately below: the restore rewrites both on purpose.
        User: ['passwordHash', 'tokenVersion'],
        // 'immich' is the only source provider there is.
        UploadSource: ['provider'],
        // 'immich' is the only mirror provider there is.
        MediaMirrorTarget: ['provider'],
      })
    ).toEqual([])

    const exportRes = await app.inject({ method: 'GET', url: '/api/admin/export', headers: authHeader(admin) })
    expect(exportRes.statusCode).toBe(200)
    const archive = exportRes.rawPayload

    // --- wipe ---------------------------------------------------------
    await truncateAll()
    fs.rmSync(path.join(uploadsDir, `${assetKey}.jpg`))
    fs.rmSync(path.join(uploadsDir, 'originals', `${assetKey}.png`))
    fs.rmSync(path.join(uploadsDir, `${highlightKey}.jpg`))
    fs.rmSync(path.join(uploadsDir, `${liveKey}.jpg`))
    fs.rmSync(path.join(uploadsDir, 'branding'), { recursive: true })
    fs.rmSync(path.join(uploadsDir, 'themes'), { recursive: true })

    for (const key of pendingKeys) fs.rmSync(path.join(uploadsDir, 'originals', key), { recursive: true })

    // --- restore, as the admin whose account is in the backup -----------
    const res = await restore({ email: 'Admin@Example.com', name: 'Ignored', password: 'new-password-1' }, archive)
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.user.id).toBe(admin.id)
    expect(body.user.isAdmin).toBe(true)
    expect(body.token).toBeTruthy()
    expect(body.counts).toMatchObject({
      users: 2,
      groups: 1,
      groupMembers: 2,
      circles: 2,
      circleMembers: 3,
      posts: 4,
      postInteractions: 1,
      comments: 2,
      reactions: 2,
      favorites: 1,
      chatConversations: 2,
      chatConversationParticipants: 2,
      chatMessages: 4,
      chatReads: 2,
      mediaAlbumLinks: 1,
      mediaPersonLinks: 1,
      uploads: 7,
      highlights: 1,
      branding: 3,
      settings: 7,
      giftListGuests: 1,
      giftListItems: 2,
      giftDrawAssignments: 2,
      wikiPages: 2,
      mediaMirrorTargets: 1,
      mediaMirrors: 1,
      themeCatalogs: 1,
      installedThemes: 1,
    })

    const after = await snapshot()
    // Settings come back, credentials don't: the admin re-enters those.
    expect(await prisma.setting.findUnique({ where: { key: 'smtpPass' } })).toBeNull()
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'smtpHost' } })).value).toBe('smtp.example.com')
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'defaultLanguage' } })).value).toBe('nl')
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'themesOffered' } })).value).toBe('famlin')
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'themeDefault' } })).value).toBe('famlin')
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'mapTileCoordinateSystem' } })).value).toBe('gcj02')
    expect((await prisma.setting.findUniqueOrThrow({ where: { key: 'mapGeocodingCoordinateSystem' } })).value).toBe(
      'bd09'
    )
    expect(await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).toMatchObject({
      uiTheme: 'famlin',
      ntfyTopic: 'famlin-restore',
      language: 'nl',
    })
    expect(fs.readFileSync(path.join(uploadsDir, 'branding', 'logo-0123456789abcdef.png'), 'utf8')).toBe('logo-bytes')
    fs.rmSync(path.join(uploadsDir, 'branding'), { recursive: true })
    // Themes: rows and font files are back, but the catalog's token is not.
    expect(fs.readFileSync(path.join(uploadsDir, 'themes', 'sunset', '1.2.0', 'Sunset-Regular.woff2'), 'utf8')).toBe(
      'wOF2-font-bytes'
    )
    fs.rmSync(path.join(uploadsDir, 'themes'), { recursive: true })
    expect((await prisma.themeCatalog.findUniqueOrThrow({ where: { id: catalog.id } })).token).toBeNull()
    expect(exportRes.body).not.toContain('ghp_restoretoken1234567890')
    expect(after).toEqual({
      ...before,
      uploads: before.uploads.map((upload) =>
        pendingKeys.includes(upload.assetKey)
          ? { ...upload, processingStatus: 'queued', processingStartedAt: null, processingError: null }
          : upload
      ),
    })
    for (const key of pendingKeys) {
      expect(fs.readFileSync(path.join(uploadsDir, 'originals', key, 'photo.jpg'), 'utf8')).toBe('pending-source')
    }

    // Files are back under their original paths.
    expect(fs.readFileSync(path.join(uploadsDir, `${assetKey}.jpg`), 'utf8')).toBe('fake-jpeg-bytes')
    expect(fs.readFileSync(path.join(uploadsDir, 'originals', `${assetKey}.png`), 'utf8')).toBe('fake-original-bytes')
    expect(fs.readFileSync(path.join(uploadsDir, `${highlightKey}.jpg`), 'utf8')).toBe('highlight-bytes')
    // A live story, its photo, and every view/private reply stay out of a restore.
    expect(fs.existsSync(path.join(uploadsDir, `${liveKey}.jpg`))).toBe(false)
    expect(await prisma.story.count({ where: { pinnedAt: null } })).toBe(0)
    expect(await prisma.storyView.count()).toBe(0)
    expect(await prisma.storyReply.count()).toBe(0)
    // ...and no scratch directory is left behind.
    expect(fs.readdirSync(uploadsDir).filter((n) => n.startsWith('.restore-'))).toEqual([])

    // The restorer logs in with the password they just chose; the other
    // restored member keeps theirs.
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'admin@example.com', password: 'new-password-1' },
    })
    expect(login.statusCode).toBe(200)
    const restoredMember = await prisma.user.findUniqueOrThrow({ where: { id: member.id } })
    expect(restoredMember.tokenVersion).toBe(RESTORED_TOKEN_VERSION)
    const memberLogin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'member@example.com', password: 'member-password' },
    })
    // Their password still works, and so does their two-step verification:
    // it asks for the code.
    expect(memberLogin.statusCode).toBe(401)
    expect(memberLogin.json().code).toBe('twoFactorRequired')

    // A token issued before the restore no longer authenticates.
    const stale = await app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(member) })
    expect(stale.statusCode).toBe(401)

    // The restored circle still narrows the audience: the member isn't in it.
    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${body.token}` },
    })
    expect(me.statusCode).toBe(200)
    const memberFeed = await app.inject({
      method: 'GET',
      url: `/api/posts/${circlePost.id}`,
      headers: authHeader({ ...member, tokenVersion: RESTORED_TOKEN_VERSION }),
    })
    expect(memberFeed.statusCode).toBe(404)
  })

  it('creates a separate admin account when the email is not in the backup', async () => {
    const admin = await createUser({ isAdmin: true, email: 'someone@example.com' })
    await createGroupWithMember(admin)
    const archive = (await app.inject({ method: 'GET', url: '/api/admin/export', headers: authHeader(admin) }))
      .rawPayload
    await truncateAll()

    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(200)
    expect(res.json().user.email).toBe('restorer@example.com')
    expect(await prisma.user.count()).toBe(2)
    const restored = await prisma.user.findUniqueOrThrow({ where: { id: admin.id } })
    expect(restored.isAdmin).toBe(true)
  })

  it('restores a Famlin backup without account fields: everyone signs in as before', async () => {
    const admin = await createUser({ isAdmin: true, email: 'admin@example.com', password: 'admin-password-1' })
    const member = await createUser({ email: 'member@example.com', password: 'member-password-1' })
    const group = await createGroupWithMember(admin)
    await addMember(group.id, member.id)
    await prisma.user.update({ where: { id: member.id }, data: { tokenVersion: RESTORED_TOKEN_VERSION + 5 } })
    const archive = (await app.inject({ method: 'GET', url: '/api/admin/export', headers: authHeader(admin) }))
      .rawPayload
    await truncateAll()

    const res = await restore({}, archive)
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body).toMatchObject({ restored: true, counts: { users: 2, groups: 1 } })
    expect(body.token).toBeUndefined()
    expect(await prisma.user.count()).toBe(2)

    for (const [email, password] of [
      ['admin@example.com', 'admin-password-1'],
      ['member@example.com', 'member-password-1'],
    ]) {
      const login = await app.inject({ method: 'POST', url: '/api/auth/login', payload: { email, password } })
      expect(login.statusCode).toBe(200)
    }
    // Sessions from before the restore die, even ones issued after an earlier restore.
    const restoredMember = await prisma.user.findUniqueOrThrow({ where: { id: member.id } })
    expect(restoredMember.tokenVersion).toBe(RESTORED_TOKEN_VERSION + 6)
    const stale = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: authHeader({ ...member, tokenVersion: RESTORED_TOKEN_VERSION + 5 }),
    })
    expect(stale.statusCode).toBe(401)
  })

  it('flattens replies to replies from an older backup', async () => {
    const admin = await createUser({ isAdmin: true, email: 'admin@example.com', password: 'admin-password-1' })
    const group = await createGroupWithMember(admin)
    const post = await createPost({ groupId: group.id, authorId: admin.id })
    const comment = (parentId?: string) => createComment({ postId: post.id, authorId: admin.id, parentId })
    const root = await comment()
    const reply = await comment(root.id)
    const nested = await comment(reply.id)
    const deeper = await comment(nested.id)
    const archive = (await app.inject({ method: 'GET', url: '/api/admin/export', headers: authHeader(admin) }))
      .rawPayload
    await truncateAll()

    const res = await restore({}, archive)
    expect(res.statusCode).toBe(200)
    const parents = new Map((await prisma.comment.findMany()).map((c) => [c.id, c.parentId]))
    expect(parents).toEqual(
      new Map([
        [root.id, null],
        [reply.id, root.id],
        [nested.id, root.id],
        [deeper.id, root.id],
      ])
    )
  })

  it('asks for account fields when the archive is an older export without credentials', async () => {
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: pkg.version }),
      'data/users.json': JSON.stringify([
        {
          id: 'u1',
          email: 'old@example.com',
          name: 'Old',
          isAdmin: true,
          // Ignored: a format-1 archive carries no credentials.
          passwordHash: '$2b$04$abcdefghijklmnopqrstuuJ0b1H8wqk3mTgWbE2DtJ3sJ5w8.0wqy',
          createdAt: new Date().toISOString(),
        },
      ]),
      'data/groups.json': '[]',
    })
    const res = await restore({}, archive)
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('restoreAdminRequired')
    expect(await prisma.user.count()).toBe(0)

    const withAdmin = await restore(adminFields, archive)
    expect(withAdmin.statusCode).toBe(200)
    expect(withAdmin.json().token).toBeTruthy()
    expect((await prisma.user.findUniqueOrThrow({ where: { id: 'u1' } })).passwordHash).toBeNull()
  })

  it('asks for account fields when a backup has no admin account', async () => {
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: pkg.version, format: 2, credentials: true }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
    })
    const res = await restore({}, archive)
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('restoreAdminRequired')
  })

  it('never writes a credential setting from an archive', async () => {
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: pkg.version, format: 2, credentials: true }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
      'data/settings.json': JSON.stringify([{ key: 'smtpPass', value: 'planted' }]),
    })
    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(400)
    expect(await prisma.setting.findUnique({ where: { key: 'smtpPass' } })).toBeNull()
  })

  it('copies media a backup lacks from the backups mirror, including files deleted since', async () => {
    const mirror = fs.mkdtempSync(path.join(os.tmpdir(), 'famlin-mirror-'))
    const live = `${crypto.randomUUID()}.jpg`
    const deleted = `originals/${crypto.randomUUID()}.png`
    fs.writeFileSync(path.join(mirror, live), 'live-bytes')
    fs.mkdirSync(path.join(mirror, '.deleted', '2026-01-02', 'originals'), { recursive: true })
    fs.writeFileSync(path.join(mirror, '.deleted', '2026-01-02', deleted), 'deleted-bytes')
    const archive = await zipOf({
      'manifest.json': JSON.stringify({
        serverVersion: pkg.version,
        format: 2,
        credentials: true,
        includeMedia: false,
        mediaLocation: 'mirror',
        requiredMedia: [
          { key: live, size: 10 },
          { key: deleted, size: 13 },
        ],
      }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
    })
    const zip = path.join(mirror, 'archive.zip')
    fs.writeFileSync(zip, archive)
    const workDir = fs.mkdtempSync(path.join(uploadsDir, '.restore-test-'))
    try {
      const result = await restoreArchive({
        zipPath: zip,
        workDir,
        admin: { ...adminFields, passwordHash: 'x' },
        lockKey: 1n,
        mirrorDir: mirror,
      })
      expect(result.counts.mirroredFiles).toBe(2)
      expect(fs.readFileSync(path.join(uploadsDir, live), 'utf8')).toBe('live-bytes')
      expect(fs.readFileSync(path.join(uploadsDir, deleted), 'utf8')).toBe('deleted-bytes')
      // Copied, not moved: the mirror is still a complete backup.
      expect(fs.existsSync(path.join(mirror, live))).toBe(true)
    } finally {
      fs.rmSync(mirror, { recursive: true, force: true })
      fs.rmSync(workDir, { recursive: true, force: true })
      fs.rmSync(path.join(uploadsDir, live), { force: true })
      fs.rmSync(path.join(uploadsDir, deleted), { force: true })
    }
  })

  it('enables scheduled backups on the restored new install', async () => {
    const admin = await createUser({ isAdmin: true, email: 'someone@example.com' })
    await createGroupWithMember(admin)
    const archive = (await app.inject({ method: 'GET', url: '/api/admin/export', headers: authHeader(admin) }))
      .rawPayload
    await truncateAll()

    expect((await restore(adminFields, archive)).statusCode).toBe(200)
    const row = await prisma.setting.findUnique({ where: { key: 'backupEnabled' } })
    expect(row?.value).toBe('true')
  })

  it('restores legacy uploads without processing fields using schema defaults', async () => {
    const assetKey = crypto.randomUUID()
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: pkg.version }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
      'data/uploads.json': JSON.stringify([
        {
          id: 'legacy-upload',
          assetKey,
          uploaderId: null,
          circleId: null,
          bound: true,
          createdAt: new Date().toISOString(),
        },
      ]),
    })
    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(200)
    expect(await prisma.upload.findUniqueOrThrow({ where: { assetKey } })).toMatchObject({
      processingStatus: 'ready',
      mediaKind: 'image',
      sourceFilename: null,
      mediaUrl: null,
      thumbnailUrl: null,
      motionAssetKey: null,
      groupIds: [],
      serverWide: false,
    })
  })

  it('409s once the instance has any user, and writes nothing', async () => {
    const admin = await createUser({ isAdmin: true })
    const archive = (await app.inject({ method: 'GET', url: '/api/admin/export', headers: authHeader(admin) }))
      .rawPayload

    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(409)
    expect(await prisma.user.count()).toBe(1)
  })

  it('400s without an archive', async () => {
    const res = await restore(adminFields)
    expect(res.statusCode).toBe(400)
    expect(await prisma.user.count()).toBe(0)
  })

  it('400s for a file that is not a zip', async () => {
    const res = await restore(adminFields, Buffer.from('definitely not a zip file'))
    expect(res.statusCode).toBe(400)
    expect(await prisma.user.count()).toBe(0)
  })

  it('400s for a zip that is not a Famlin export', async () => {
    const res = await restore(adminFields, await zipOf({ 'hello.txt': 'hi' }))
    expect(res.statusCode).toBe(400)
    expect(await prisma.user.count()).toBe(0)
  })

  it('refuses a media-free restore before DB writes when required files are absent or changed', async () => {
    const key = `${crypto.randomUUID()}.jpg`
    const archive = await zipOf({
      'manifest.json': JSON.stringify({
        serverVersion: pkg.version,
        includeMedia: false,
        requiredMedia: [{ key, size: 8 }],
      }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
    })
    const absent = await restore(adminFields, archive)
    expect(absent.statusCode).toBe(400)
    expect(absent.json().missingMedia).toEqual([key])
    expect(await prisma.user.count()).toBe(0)
    fs.writeFileSync(path.join(uploadsDir, key), 'wrong size')
    try {
      const changed = await restore(adminFields, archive)
      expect(changed.statusCode).toBe(400)
      expect(await prisma.user.count()).toBe(0)
      fs.writeFileSync(path.join(uploadsDir, key), '12345678')
      const restored = await restore(adminFields, archive)
      expect(restored.statusCode).toBe(200)
      expect(fs.readFileSync(path.join(uploadsDir, key), 'utf8')).toBe('12345678')
    } finally {
      fs.rmSync(path.join(uploadsDir, key), { force: true })
    }
  })

  it('refuses an archive from a newer server version', async () => {
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: '999.0.0' }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
    })
    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(400)
    expect(res.json().error).toMatch(/newer version/)
    expect(await prisma.user.count()).toBe(0)
  })

  it('rolls back everything when the archive references missing rows', async () => {
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: pkg.version }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
      'data/posts.json': JSON.stringify([
        {
          id: 'p1',
          authorId: 'nobody',
          groupId: 'nowhere',
          createdAt: new Date().toISOString(),
          uploadedAssetUrls: [],
        },
      ]),
    })
    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(400)
    expect(await prisma.user.count()).toBe(0)
  })

  it('skips restore scratch directories that ended up inside an archive', async () => {
    const archive = await zipOf({
      'manifest.json': JSON.stringify({ serverVersion: pkg.version }),
      'data/users.json': '[]',
      'data/groups.json': '[]',
      'uploads/.restore-evil/x.jpg': 'nope',
    })
    const res = await restore(adminFields, archive)
    expect(res.statusCode).toBe(200)
    expect(fs.existsSync(path.join(uploadsDir, '.restore-evil'))).toBe(false)
  })
})

describe('isNewerVersion', () => {
  it('compares semver triples', () => {
    expect(isNewerVersion('1.0.0', '0.9.9')).toBe(true)
    expect(isNewerVersion('0.7.1', '0.7.0')).toBe(true)
    expect(isNewerVersion('0.7.0', '0.7.0')).toBe(false)
    expect(isNewerVersion('0.6.12', '0.7.0')).toBe(false)
  })
})
