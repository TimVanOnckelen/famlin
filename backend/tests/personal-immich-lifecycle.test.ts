// Every row of the lifecycle table of issue #660.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import crypto from 'crypto'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import yauzl from 'yauzl'
import { prisma } from '../src/db.js'
import { config, uploadsDir } from '../src/config.js'
import { getStorage } from '../src/services/storage/registry.js'
import { uploadSourceKey } from '../src/services/uploadSources.js'
import { updateSettings, __resetSettingsCacheForTests } from '../src/services/settings.js'
import { __resetLiveAssetCacheForTests } from '../src/services/personalImmich/live.js'
import { runPersonalImmichDisconnects } from '../src/services/personalImmich/disconnect.js'
import { safeOriginalName } from '../src/services/personalImmich/keep.js'
import { buildExportArchive } from '../src/services/export.js'
import { restoreArchive } from '../src/services/import.js'
import { buildMemberExportArchive } from '../src/services/memberExport.js'
import { dumpDatabase, PgToolNotInstalledError, runPgTool } from '../src/services/backup/dbDump.js'
import { buildTestApp, createUser } from './helpers.js'
import { personalImmichTest } from './personalImmichShareHelpers.js'

// Only the explicit runs below process disconnects, never the timer.
vi.mock('../src/services/personalImmich/disconnect.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/personalImmich/disconnect.js')>()),
  startPersonalImmichDisconnectWorker: () => async () => {},
}))

async function zipEntries(archive: NodeJS.ReadableStream & { finalize(): unknown }, file: string) {
  const out = fs.createWriteStream(file)
  const done = new Promise((resolve, reject) => out.on('close', resolve).on('error', reject))
  archive.pipe(out)
  await archive.finalize()
  await done
  const entries = new Map<string, string>()
  await new Promise<void>((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err)
      zip.on('end', resolve).on('error', reject)
      zip.on('entry', (entry: yauzl.Entry) => {
        zip.openReadStream(entry, async (streamError, stream) => {
          if (streamError || !stream) return reject(streamError)
          const chunks: Buffer[] = []
          for await (const chunk of stream) chunks.push(chunk as Buffer)
          entries.set(entry.fileName, Buffer.concat(chunks).toString())
          zip.readEntry()
        })
      })
      zip.readEntry()
    })
  })
  await fsp.rm(file, { force: true })
  return entries
}

describe('My Immich: lifecycle of shared media', () => {
  let app: FastifyInstance
  const t = personalImmichTest(() => app)

  beforeAll(async () => {
    app = await buildTestApp()
  })
  afterAll(async () => {
    await app.close()
  })
  beforeEach(t.reset)
  afterEach(() => {
    vi.restoreAllMocks()
  })

  // A photo and a video posted to a family with one other member.
  async function posted() {
    const mia = await t.connected()
    const friend = await createUser()
    const group = await t.family(mia.user, friend)
    const imageAsset = t.photo(mia.userId, { originalFileName: 'beach.heic', original: Buffer.from('PHOTO-ORIGINAL') })
    const videoAsset = t.video(mia.userId, { originalFileName: 'clip.mov', original: Buffer.from('VIDEO-ORIGINAL') })
    const image = await t.shareOne(mia.user, imageAsset)
    const clip = await t.shareOne(mia.user, videoAsset)
    const post = await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: [image.url, clip.url] })
    return { mia, friend, group, image, clip, imageAsset, videoAsset, post }
  }
  type Posted = Awaited<ReturnType<typeof posted>>

  async function expectLive({ friend, image, clip }: Posted, live: boolean) {
    __resetLiveAssetCacheForTests()
    const status = live ? 200 : 503
    expect((await t.request(friend, 'GET', t.original(image.key))).statusCode).toBe(status)
    expect((await t.request(friend, 'GET', t.original(clip.key))).statusCode).toBe(status)
    expect((await t.request(friend, 'GET', clip.url)).statusCode).toBe(status)
    // The reduced copies stay either way.
    for (const url of [image.url, image.thumbnailUrl, clip.thumbnailUrl]) {
      expect((await t.request(friend, 'GET', url)).statusCode).toBe(200)
    }
  }

  const connection = (userId: string) => prisma.userImmichConnection.findUnique({ where: { userId } })
  const disconnect = async (user: Posted['mia']['user'], sharedMedia: 'keep' | 'remove', skipFailed = false) => {
    const res = await t.request(user, 'POST', '/api/personal-immich/connection/disconnect', {
      sharedMedia,
      skipFailed,
    })
    expect(res.statusCode, res.body).toBe(200)
    return res.json()
  }
  const reconnect = (user: Posted['mia']['user'], apiKey: string) =>
    t.request(user, 'PUT', '/api/personal-immich/connection', { apiKey })

  it('completes at once when nothing is shared, and 404s without a connection', async () => {
    const mia = await t.connected()
    expect((await disconnect(mia.user, 'keep')).status).toBe('disconnected')
    expect(await connection(mia.user.id)).toBeNull()
    const again = await t.request(mia.user, 'POST', '/api/personal-immich/connection/disconnect', {
      sharedMedia: 'keep',
    })
    expect(again.statusCode).toBe(404)
  })

  it('keep: copies originals and videos into Famlin, then forgets the key', async () => {
    const setup = await posted()
    const { mia, friend, image, clip } = setup
    const started = await disconnect(mia.user, 'keep')
    expect(started).toMatchObject({ status: 'disconnecting', disconnect: { mode: 'keep', remaining: 2, failed: 0 } })
    for (const url of ['/api/personal-immich/timeline', '/api/personal-immich/albums']) {
      expect((await t.request(mia.user, 'GET', url)).json().code).toBe('immichDisconnecting')
    }
    expect((await t.shareRequest(mia.user, [setup.imageAsset.id])).json().code).toBe('immichDisconnecting')
    const again = await t.request(mia.user, 'POST', '/api/personal-immich/connection/disconnect', {
      sharedMedia: 'remove',
    })
    expect(again.statusCode).toBe(409)
    // Live serving keeps working while it copies.
    await expectLive(setup, true)

    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()

    t.state.immich.down = true
    __resetLiveAssetCacheForTests()
    const photo = await t.request(friend, 'GET', t.original(image.key))
    expect([photo.statusCode, photo.body]).toEqual([200, 'PHOTO-ORIGINAL'])
    expect(photo.headers['content-disposition']).toContain('beach.heic')
    expect(photo.headers['content-type']).toBe('image/heic')
    expect((await t.request(friend, 'GET', t.original(clip.key))).body).toBe('VIDEO-ORIGINAL')
    const video = await t.request(friend, 'GET', clip.url, undefined, { range: 'bytes=1-3' })
    expect([video.statusCode, video.body]).toEqual([206, '123'])
    const upload = await prisma.upload.findUniqueOrThrow({ where: { assetKey: clip.key } })
    expect(upload.sourceFilename).toBe(`${clip.key}/clip.mov`)
    const source = await prisma.uploadSource.findUniqueOrThrow({ where: { assetKey: clip.key } })
    expect(source.keptAt).not.toBeNull()
  })

  it('keep: a failed copy is shown, keeps the key, and can be retried', async () => {
    const setup = await posted()
    const { mia, videoAsset, clip, image } = setup
    videoAsset.isTrashed = true
    await disconnect(mia.user, 'keep')
    await runPersonalImmichDisconnects()

    const state = (await t.request(mia.user, 'GET', '/api/personal-immich/connection')).json()
    expect(state).toMatchObject({ status: 'disconnectFailed', disconnect: { remaining: 1, failed: 1 } })
    expect((await connection(mia.user.id))!.encryptedApiKey).not.toBeNull()
    expect((await t.request(mia.user, 'GET', '/api/personal-immich/timeline')).json().code).toBe('immichDisconnecting')
    expect(await getStorage().stat(`${clip.key}.mp4`)).toBeNull()
    expect((await prisma.uploadSource.findUniqueOrThrow({ where: { assetKey: image.key } })).keptAt).not.toBeNull()

    videoAsset.isTrashed = false
    await disconnect(mia.user, 'keep')
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()
    expect(await getStorage().stat(`${clip.key}.mp4`)).not.toBeNull()
  })

  it('keep: finishing without the failed ones leaves them reduced', async () => {
    const setup = await posted()
    const { mia, friend, clip, image } = setup
    t.state.immich.down = true
    await disconnect(mia.user, 'keep')
    await runPersonalImmichDisconnects()
    expect((await connection(mia.user.id))!.disconnectStatus).toBe('failed')

    await disconnect(mia.user, 'keep', true)
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()
    t.state.immich.down = false
    await expectLive(setup, false)
    expect(await prisma.upload.count({ where: { assetKey: { in: [clip.key, image.key] } } })).toBe(2)
    expect((await t.request(friend, 'GET', image.url)).statusCode).toBe(200)
  })

  it('keep: a new key cancels a failed disconnect', async () => {
    const setup = await posted()
    t.state.immich.revokeKey(setup.mia.apiKey)
    await disconnect(setup.mia.user, 'keep')
    await runPersonalImmichDisconnects()
    const res = await reconnect(setup.mia.user, t.state.immich.addKey(setup.mia.userId))
    expect(res.json().status).toBe('connected')
    await expectLive(setup, true)
  })

  it('remove: withdraws the media everywhere, then deletes the files', async () => {
    const mia = await t.connected()
    const friend = await createUser()
    const group = await t.family(mia.user, friend)
    await prisma.group.update({ where: { id: group.id }, data: { chitchatEnabled: true } })
    const share = () => t.shareOne(mia.user, t.photo(mia.userId))
    const items = []
    for (let i = 0; i < 12; i++) items.push(await share())
    const [onPost, cover, onComment, onlyComment, repliedTo, checkin, album, chat, chatText, story, avatar, wiki] =
      items
    const clip = await t.shareOne(mia.user, t.video(mia.userId))
    const ownUpload = `/uploads/${crypto.randomUUID()}.jpg`
    await prisma.upload.create({
      data: { assetKey: ownUpload.slice(9, -4), uploaderId: mia.user.id, bound: true, groupIds: [group.id] },
    })

    const post = await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: [onPost.url, ownUpload, clip.url] })
    const albumPost = await t.post(mia.user, {
      groupId: group.id,
      type: 'ALBUM',
      typeData: { title: 'A', coverPhotoUrl: cover.url },
    })
    const trip = await t.post(mia.user, {
      groupId: group.id,
      type: 'TRIP',
      typeData: { title: 'T', startDate: '2020-01-01' },
    })
    const interact = async (id: string, key: string, value: object) =>
      expect(
        (await t.request(mia.user, 'POST', `/api/posts/${id}/interactions`, { key, value })).statusCode
      ).toBeLessThan(300)
    await interact(albumPost.id, 'addPhotos', { photoUrls: [album.url] })
    await interact(trip.id, 'checkin', { place: 'Ghent', photoUrls: [checkin.url] })
    const comment = async (body: object) => {
      const res = await t.request(mia.user, 'POST', `/api/posts/${post.id}/comments`, body)
      expect(res.statusCode, res.body).toBeLessThan(300)
      return res.json().id as string
    }
    const withText = await comment({ content: 'hi', attachmentUrls: [onComment.url], assetUrl: onPost.url })
    const onlyPhoto = await comment({ attachmentUrls: [onlyComment.url] })
    const parent = await comment({ attachmentUrls: [repliedTo.url] })
    const reply = await comment({ content: 'nice', parentId: parent })
    const message = async (body: object) => {
      const res = await t.request(mia.user, 'POST', `/api/chat/groups/${group.id}/messages`, body)
      expect(res.statusCode, res.body).toBeLessThan(300)
      return res.json().id as string
    }
    const photoMessage = await message({ attachmentUrl: chat.url })
    const textMessage = await message({ content: 'look', attachmentUrl: chatText.url })
    const storyRes = await t.request(mia.user, 'POST', '/api/stories', { imageUrl: story.url, groupId: group.id })
    expect(storyRes.statusCode, storyRes.body).toBeLessThan(300)
    await prisma.user.update({ where: { id: mia.user.id }, data: { avatarUrl: avatar.url } })
    const page = await prisma.wikiPage.create({
      data: { groupId: group.id, title: 'W', content: `before ![a](${wiki.url} "t") after`, createdById: mia.user.id },
    })

    // One already kept stays.
    const keptAsset = t.photo(mia.userId)
    const kept = await t.shareOne(mia.user, keptAsset)
    // By an earlier, completed disconnect.
    await prisma.uploadSource.update({ where: { assetKey: kept.key }, data: { keptAt: new Date(0) } })
    await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: [kept.url] })

    await disconnect(mia.user, 'remove')
    expect((await connection(mia.user.id))!.encryptedApiKey).toBeNull()
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()

    const commentRow = (id: string) => prisma.comment.findUnique({ where: { id } })
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).uploadedAssetUrls).toEqual([ownUpload])
    expect((await prisma.post.findUniqueOrThrow({ where: { id: albumPost.id } })).typeData).toMatchObject({
      title: 'A',
      coverPhotoUrl: null,
    })
    expect(await commentRow(withText)).toMatchObject({ content: 'hi', attachmentUrls: [], assetUrl: null })
    expect(await commentRow(onlyPhoto)).toBeNull()
    expect(await commentRow(parent)).toMatchObject({ content: '', attachmentUrls: [], attachmentUrl: null })
    expect(await commentRow(reply)).not.toBeNull()
    expect(await prisma.comment.count({ where: { postId: albumPost.id } })).toBe(0)
    const checkins = await prisma.comment.findMany({ where: { postId: trip.id } })
    expect(checkins).toHaveLength(1)
    expect(checkins[0].metadata).toMatchObject({ kind: 'trip_checkin', place: 'Ghent', photoUrls: [] })
    expect(await prisma.chatMessage.findUnique({ where: { id: photoMessage } })).toBeNull()
    expect(await prisma.chatMessage.findUnique({ where: { id: textMessage } })).toMatchObject({ attachmentUrl: null })
    expect(await prisma.story.count({ where: { authorId: mia.user.id } })).toBe(0)
    expect((await prisma.user.findUniqueOrThrow({ where: { id: mia.user.id } })).avatarUrl).toBeNull()
    expect((await prisma.wikiPage.findUniqueOrThrow({ where: { id: page.id } })).content).toBe('before  after')

    for (const item of [...items, clip]) {
      expect(await getStorage().stat(`${item.key}-thumbnail.jpg`)).toBeNull()
      expect(await getStorage().stat(`${item.key}.jpg`)).toBeNull()
      expect(await prisma.upload.findUnique({ where: { assetKey: item.key } })).toBeNull()
    }
    expect(await prisma.upload.findUnique({ where: { assetKey: kept.key } })).not.toBeNull()
    expect(await getStorage().stat(`${kept.key}.jpg`)).not.toBeNull()
  })

  it('admin turns the option off: browsing stops, shared media keeps working', async () => {
    const setup = await posted()
    await updateSettings({ immichPersonalEnabled: false })
    __resetSettingsCacheForTests()
    expect((await t.request(setup.mia.user, 'GET', '/api/personal-immich/timeline')).statusCode).toBe(403)
    await expectLive(setup, true)
    // Leaving still works.
    await disconnect(setup.mia.user, 'keep')
    await runPersonalImmichDisconnects()
    expect(await connection(setup.mia.user.id)).toBeNull()
  })

  it('admin changes the Immich URL: keys are deleted, reduced copies only', async () => {
    const setup = await posted()
    await updateSettings({ immichServerUrl: 'http://other.test' })
    __resetSettingsCacheForTests()
    expect(await connection(setup.mia.user.id)).toBeNull()
    await expectLive(setup, false)
  })

  it('key revoked: reconnect prompt, live again only for the same Immich user', async () => {
    const setup = await posted()
    const { mia } = setup
    t.state.immich.revokeKey(mia.apiKey)
    await expectLive(setup, false)
    expect((await t.request(mia.user, 'GET', '/api/personal-immich/connection')).json().status).toBe('reconnect')

    const other = t.state.immich.addUser('Other')
    expect((await reconnect(mia.user, other.apiKey)).json().code).toBe('immichAccountMismatch')

    expect((await reconnect(mia.user, t.state.immich.addKey(mia.userId))).statusCode).toBe(200)
    await expectLive(setup, true)

    // Left without keeping, then connected as somebody else: stays reduced.
    t.state.immich.down = true
    await disconnect(mia.user, 'keep', true)
    await runPersonalImmichDisconnects()
    t.state.immich.down = false
    expect((await reconnect(mia.user, other.apiKey)).statusCode).toBe(200)
    await expectLive(setup, false)
  })

  it('account deleted: the connection, sources and posts go with it', async () => {
    const setup = await posted()
    const res = await t.request(setup.mia.user, 'DELETE', '/api/auth/me')
    expect(res.statusCode, res.body).toBeLessThan(300)
    expect(await connection(setup.mia.user.id)).toBeNull()
    expect(await prisma.uploadSource.count({ where: { ownerId: setup.mia.user.id } })).toBe(0)
    expect((await t.request(setup.friend, 'GET', t.original(setup.image.key))).statusCode).toBe(404)
  })

  it('member export lists only the caller’s own source references, never keys', async () => {
    const setup = await posted()
    const own = await zipEntries(
      await buildMemberExportArchive(setup.mia.user.id, () => {}),
      path.join(os.tmpdir(), `famlin-member-${crypto.randomUUID()}.zip`)
    )
    const sources = JSON.parse(own.get('data/upload-sources.json')!)
    expect(sources.map((s: { assetId: string }) => s.assetId).sort()).toEqual(
      [setup.imageAsset.id, setup.videoAsset.id].sort()
    )
    const theirs = await zipEntries(
      await buildMemberExportArchive(setup.friend.id, () => {}),
      path.join(os.tmpdir(), `famlin-member-${crypto.randomUUID()}.zip`)
    )
    expect(JSON.parse(theirs.get('data/upload-sources.json')!)).toEqual([])
    for (const text of [...own.values(), ...theirs.values()]) {
      expect(text).not.toContain(setup.mia.apiKey)
      expect(text).not.toContain('encryptedApiKey')
    }
    expect([...theirs.values()].join()).not.toContain(setup.imageAsset.id)
  })

  it('backup restored: members reconnect, reduced copies until then', async () => {
    const setup = await posted()
    await prisma.user.update({ where: { id: setup.mia.user.id }, data: { isAdmin: true } })
    const work = await fsp.mkdtemp(path.join(uploadsDir, '.restore-test-'))
    const zipPath = path.join(work, 'backup.zip')
    // zipEntries removes its file, so keep a second copy to restore from.
    const entries = await zipEntries(await buildExportArchive(true, () => {}), path.join(work, 'read.zip'))
    const copy = fs.createWriteStream(zipPath)
    const archive = await buildExportArchive(true, () => {})
    const written = new Promise((resolve) => copy.on('close', resolve))
    archive.pipe(copy)
    await archive.finalize()
    await written
    expect([...entries.keys()]).toContain('data/upload-sources.json')
    expect([...entries.values()].join()).not.toContain('encryptedApiKey')

    await restoreArchive({ zipPath, workDir: work, lockKey: 660n, replaceExisting: true })
    await fsp.rm(work, { recursive: true, force: true })
    __resetSettingsCacheForTests()
    expect(await prisma.userImmichConnection.count()).toBe(0)
    expect(await prisma.uploadSource.count({ where: { ownerId: setup.mia.user.id } })).toBe(2)

    // Restored accounts have a new tokenVersion.
    const tokens = await prisma.user.findMany({ where: { id: { in: [setup.mia.user.id, setup.friend.id] } } })
    const fresh = (id: string) => tokens.find((u) => u.id === id)!
    const restored = { ...setup, friend: fresh(setup.friend.id) }
    await updateSettings({ immichServerUrl: 'http://immich.test', immichPersonalEnabled: true })
    __resetSettingsCacheForTests()
    await expectLive(restored, false)
    expect((await reconnect(fresh(setup.mia.user.id), setup.mia.apiKey)).statusCode).toBe(200)
    await expectLive(restored, true)
  })

  it('a database dump has the sources but never the key table’s rows', async (ctx) => {
    await posted()
    const dir = path.join(os.tmpdir(), `famlin-dump-${crypto.randomUUID()}`)
    let file: string
    try {
      ;({ file } = await dumpDatabase(dir, new Date()))
    } catch (err) {
      // CI runners don't always have a matching pg_dump.
      if (err instanceof PgToolNotInstalledError || /version mismatch/.test(String(err))) return ctx.skip()
      throw err
    }
    const password = new URL(config.DATABASE_URL).password
    const sql = await runPgTool('pg_restore', ['-f', '-', path.join(dir, file)], password, 50_000_000)
    expect(sql).toContain('CREATE TABLE public."UserImmichConnection"')
    expect(sql).not.toMatch(/COPY public\."UserImmichConnection"/)
    expect(sql).toMatch(/COPY public\."UploadSource"/)
    await fsp.rm(dir, { recursive: true, force: true })
  })

  it('two containers never work on the same disconnect', async () => {
    const setup = await posted()
    await disconnect(setup.mia.user, 'keep')
    await prisma.userImmichConnection.update({
      where: { userId: setup.mia.user.id },
      data: { disconnectClaimedAt: new Date() },
    })
    await runPersonalImmichDisconnects()
    expect((await connection(setup.mia.user.id))!.disconnectStatus).toBe('running')
    // A stale claim is taken over after a crash.
    await prisma.userImmichConnection.update({
      where: { userId: setup.mia.user.id },
      data: { disconnectClaimedAt: new Date(Date.now() - 10 * 60_000) },
    })
    await runPersonalImmichDisconnects()
    expect(await connection(setup.mia.user.id)).toBeNull()
  })

  it('sanitizes stored file names', () => {
    expect(safeOriginalName('..')).toBe('original')
    expect(safeOriginalName('../../etc/passwd')).toBe('passwd')
    expect(safeOriginalName('a\\b\u0000.jpg')).toBe('b.jpg')
    expect(safeOriginalName(`${'x'.repeat(300)}.jpeg`)).toHaveLength(100)
    expect(() => uploadSourceKey(`abc/${safeOriginalName('é vrij.jpg')}`)).not.toThrow()
  })
})
