import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import sharp from 'sharp'
import { prisma } from '../src/db.js'
import { getStorage } from '../src/services/storage/registry.js'
import { __resetLiveAssetCacheForTests } from '../src/services/personalImmich/live.js'
import { privateUploadKeys, qualifyingUploads } from '../src/services/mediaMirror.js'
import { updateSettings, __resetSettingsCacheForTests } from '../src/services/settings.js'
import { buildTestApp, createUser } from './helpers.js'
import { personalImmichTest, SERVER_KEY, type TestUser } from './personalImmichShareHelpers.js'

describe('My Immich: sharing and live serving', () => {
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

  it('stores a reduced copy without location, and no file for a video', async () => {
    const mia = await t.connected()
    const items = await t.share(mia.user, t.photo(mia.userId), t.video(mia.userId))
    expect(items.map((i) => i.type)).toEqual(['IMAGE', 'VIDEO'])
    const [image, clip] = items.map((i) => i.url.slice('/uploads/'.length))
    expect(image).toMatch(/\.jpg$/)
    expect(clip).toMatch(/\.mp4$/)

    const res = await t.request(mia.user, 'GET', items[0].url)
    expect(res.statusCode).toBe(200)
    const metadata = await sharp(res.rawPayload).metadata()
    expect(metadata.exif).toBeUndefined()
    expect(Math.max(metadata.width!, metadata.height!)).toBe(1920)
    const thumbnail = await t.request(mia.user, 'GET', items[0].thumbnailUrl)
    expect((await sharp(thumbnail.rawPayload).metadata()).width).toBe(400)
    expect(await getStorage().stat(clip)).toBeNull()
    expect((await t.request(mia.user, 'GET', items[1].thumbnailUrl)).statusCode).toBe(200)

    const uploads = await prisma.upload.findMany({ include: { source: true }, where: { source: { isNot: null } } })
    expect(uploads).toHaveLength(2)
    for (const upload of uploads) {
      expect(upload).toMatchObject({ bound: false, processingStatus: 'ready', uploaderId: mia.user.id })
      expect(upload.source).toMatchObject({ ownerId: mia.user.id, immichUserId: mia.userId, keptAt: null })
    }

    const status = await t.request(mia.user, 'GET', `/api/uploads/status/${image.slice(0, -4)}`)
    expect(status.json().originalUrl).toBe(t.original(image.slice(0, -4)))
    // The server's own key is never part of any of it.
    expect(t.state.immich.requestsWith(SERVER_KEY)).toEqual([])
  })

  it('creates a new upload every time', async () => {
    const mia = await t.connected()
    const asset = t.photo(mia.userId)
    expect((await t.shareOne(mia.user, asset)).url).not.toBe((await t.shareOne(mia.user, asset)).url)
  })

  it('refuses what cannot be shared, all or nothing', async () => {
    const mia = await t.connected()
    const other = t.state.immich.addUser('Other')
    const good = t.photo(mia.userId)
    const bad = [
      t.photo(mia.userId, { isTrashed: true }),
      t.photo(mia.userId, { visibility: 'locked' }),
      t.photo(other.userId),
    ]
    const count = async () => {
      let n = 0
      for await (const _ of getStorage().list()) n++
      return n
    }
    const before = await count()
    for (const asset of bad) {
      const res = await t.shareRequest(mia.user, [good.id, asset.id])
      expect([res.statusCode, res.json().code]).toEqual([400, 'assetNotShareable'])
    }
    const long = t.video(mia.userId, { duration: 200_000 })
    const res = await t.shareRequest(mia.user, [good.id, long.id])
    expect([res.statusCode, res.json().code]).toEqual([400, 'videoTooLong'])
    // A broken preview fails after the first item was already stored.
    const broken = t.photo(mia.userId, { preview: Buffer.from('nope') })
    expect((await t.shareRequest(mia.user, [good.id, broken.id])).statusCode).toBe(400)

    expect(await count()).toBe(before)
    expect(await prisma.uploadSource.count({ where: { ownerId: mia.user.id } })).toBe(0)
  })

  it('validates ids and the attachment limit, and reports connection problems', async () => {
    const mia = await t.connected()
    const asset = t.photo(mia.userId)
    for (const ids of [[], [asset.id, asset.id], ['../x'], [asset.id.toUpperCase()]]) {
      expect((await t.shareRequest(mia.user, ids)).statusCode).toBe(400)
    }
    const many = Array.from({ length: 11 }, () => t.photo(mia.userId).id)
    expect((await t.shareRequest(mia.user, many)).json().code).toBe('tooManyAttachments')

    const nobody = await createUser()
    expect((await t.shareRequest(nobody, [asset.id])).json().code).toBe('immichNotConnected')
    t.state.immich.down = true
    const down = await t.shareRequest(mia.user, [asset.id])
    expect([down.statusCode, down.json().code]).toEqual([502, 'immichUnreachable'])
    t.state.immich.down = false
    t.state.immich.revokeKey(mia.apiKey)
    const revoked = await t.shareRequest(mia.user, [asset.id])
    expect([revoked.statusCode, revoked.json().code]).toEqual([409, 'immichReconnect'])
    await updateSettings({ immichPersonalEnabled: false })
    __resetSettingsCacheForTests()
    expect((await t.shareRequest(mia.user, [asset.id])).statusCode).toBe(403)
  })

  it('needs a signed-in session', async () => {
    const mia = await t.connected()
    const token = await t.request(mia.user, 'POST', '/api/api-tokens', { name: 'script' })
    const headers = { authorization: `Bearer ${token.json().token}` }
    for (const [url, payload] of [
      ['/api/personal-immich/share', { assetIds: [t.photo(mia.userId).id] }],
      ['/api/personal-immich/connection/disconnect', { sharedMedia: 'remove' }],
    ] as const) {
      expect((await t.request(null, 'POST', url, payload, headers)).statusCode).toBe(403)
    }
  })

  // Every surface: exactly its audience reads the display copy, the video and
  // the originals; everyone else gets 404.
  describe('audience', () => {
    async function setup() {
      const mia = await t.connected()
      const [inside, familyOnly, stranger] = [await createUser(), await createUser(), await createUser()]
      const group = await t.family(mia.user, inside, familyOnly)
      await t.family(stranger)
      return { mia, inside, familyOnly, stranger, group }
    }
    type Item = Awaited<ReturnType<typeof t.shareOne>>

    const shared = async (mia: Awaited<ReturnType<typeof t.connected>>) => ({
      image: await t.shareOne(mia.user, t.photo(mia.userId)),
      clip: await t.shareOne(mia.user, t.video(mia.userId)),
    })

    async function expectAudience(items: Item[], yes: TestUser[], no: TestUser[]) {
      for (const item of items) {
        for (const url of [item.url, item.thumbnailUrl, t.original(item.key)]) {
          for (const user of yes) expect((await t.request(user, 'GET', url)).statusCode, url).toBe(200)
          for (const user of no) expect((await t.request(user, 'GET', url)).statusCode, url).toBe(404)
        }
      }
    }

    it('is only the uploader before it is attached', async () => {
      const { mia, inside } = await setup()
      const { image, clip } = await shared(mia)
      await expectAudience([image, clip], [mia.user], [inside])
    })

    it('circle post', async () => {
      const { mia, inside, familyOnly, stranger, group } = await setup()
      const circle = await prisma.circle.create({
        data: {
          groupId: group.id,
          name: 'Close',
          members: { create: [{ userId: mia.user.id }, { userId: inside.id }] },
        },
      })
      const { image, clip } = await shared(mia)
      await t.post(mia.user, {
        groupId: group.id,
        circleId: circle.id,
        content: 'x',
        uploadedAssetUrls: [image.url, clip.url],
      })
      await expectAudience([image, clip], [mia.user, inside], [familyOnly, stranger])
    })

    it('cross-post, and removal from a family ends access', async () => {
      const { mia, inside, familyOnly, stranger, group } = await setup()
      const second = await t.family(mia.user, stranger)
      const { image, clip } = await shared(mia)
      await t.post(mia.user, { groupIds: [group.id, second.id], uploadedAssetUrls: [image.url, clip.url] })
      await expectAudience([image, clip], [inside, familyOnly, stranger], [await createUser()])
      await prisma.groupMember.deleteMany({ where: { groupId: group.id, userId: inside.id } })
      await expectAudience([image, clip], [familyOnly], [inside])
    })

    it('comment', async () => {
      const { mia, inside, stranger, group } = await setup()
      const { id } = await t.post(mia.user, { groupId: group.id, content: 'x' })
      const { image, clip } = await shared(mia)
      const res = await t.request(mia.user, 'POST', `/api/posts/${id}/comments`, {
        attachmentUrls: [image.url, clip.url],
      })
      expect(res.statusCode).toBeLessThan(300)
      await expectAudience([image, clip], [inside], [stranger])
    })

    it('direct message and family chat', async () => {
      const { mia, inside, familyOnly, stranger, group } = await setup()
      await prisma.group.update({ where: { id: group.id }, data: { chitchatEnabled: true } })
      const conversation = await t.request(mia.user, 'POST', '/api/chat/conversations', {
        kind: 'PRIVATE',
        participantIds: [inside.id],
      })
      expect(conversation.statusCode, conversation.body).toBe(200)
      const dm = await shared(mia)
      for (const item of [dm.image, dm.clip]) {
        const res = await t.request(mia.user, 'POST', `/api/chat/conversations/${conversation.json().id}/messages`, {
          attachmentUrl: item.url,
        })
        expect(res.statusCode, res.body).toBeLessThan(300)
      }
      await expectAudience([dm.image, dm.clip], [mia.user, inside], [familyOnly, stranger])

      const chat = await shared(mia)
      for (const item of [chat.image, chat.clip]) {
        const res = await t.request(mia.user, 'POST', `/api/chat/groups/${group.id}/messages`, {
          attachmentUrl: item.url,
        })
        expect(res.statusCode, res.body).toBeLessThan(300)
      }
      await expectAudience([chat.image, chat.clip], [inside, familyOnly], [stranger])
    })

    it.each([
      ['shared album', 'ALBUM', { title: 'Album' }, 'addPhotos', {}],
      ['trip check-in', 'TRIP', { title: 'Trip', startDate: '2020-01-01' }, 'checkin', { place: 'Ghent' }],
    ])('%s', async (_name, type, typeData, key, value) => {
      const { mia, inside, stranger, group } = await setup()
      const { id } = await t.post(mia.user, { groupId: group.id, type, typeData })
      const { image, clip } = await shared(mia)
      const res = await t.request(mia.user, 'POST', `/api/posts/${id}/interactions`, {
        key,
        value: { ...value, photoUrls: [image.url, clip.url] },
      })
      expect(res.statusCode, res.body).toBeLessThan(300)
      await expectAudience([image, clip], [inside], [stranger])
    })
  })

  describe('live serving', () => {
    async function sharedPair() {
      const mia = await t.connected()
      const friend = await createUser()
      const group = await t.family(mia.user, friend)
      const videoAsset = t.video(mia.userId, {
        originalFileName: 'Zomer "2026" é.mov',
        original: Buffer.from('ABCDEF'),
      })
      const clip = await t.shareOne(mia.user, videoAsset)
      await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: [clip.url] })
      return { mia, friend, clip, videoAsset }
    }

    it('plays a video with Range and HEAD, using the owner key', async () => {
      const { mia, friend, clip } = await sharedPair()
      const full = await t.request(friend, 'GET', clip.url)
      expect(full.body).toBe('0123456789')
      expect(full.headers['content-type']).toBe('video/mp4')
      expect(full.headers['cache-control']).toBe('private, no-store')
      expect(full.headers['x-content-type-options']).toBe('nosniff')

      const part = await t.request(friend, 'GET', clip.url, undefined, { range: 'bytes=2-5' })
      expect([part.statusCode, part.body, part.headers['content-range']]).toEqual([206, '2345', 'bytes 2-5/10'])
      const head = await t.request(friend, 'HEAD', clip.url)
      expect([head.statusCode, head.headers['content-length'], head.body]).toEqual([200, '10', ''])
      expect(t.state.immich.requestsWith(mia.apiKey).some((r) => r.path.includes('/video/playback'))).toBe(true)
      expect(t.state.immich.requestsWith(SERVER_KEY)).toEqual([])
    })

    it('downloads the original as an attachment', async () => {
      const { friend, clip } = await sharedPair()
      const res = await t.request(friend, 'GET', t.original(clip.key))
      expect([res.statusCode, res.body]).toEqual([200, 'ABCDEF'])
      expect(res.headers['content-type']).toBe('video/quicktime')
      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="Zomer _2026_ _.mov"; filename*=UTF-8''Zomer%20%222026%22%20%C3%A9.mov`
      )
      const part = await t.request(friend, 'GET', t.original(clip.key), undefined, { range: 'bytes=1-2' })
      expect([part.statusCode, part.body]).toEqual([206, 'BC'])
    })

    it('never serves an svg as such', async () => {
      const mia = await t.connected()
      const item = await t.shareOne(
        mia.user,
        t.photo(mia.userId, { originalMimeType: 'image/svg+xml', originalFileName: 'x.svg' })
      )
      const res = await t.request(mia.user, 'GET', t.original(item.key))
      expect(res.headers['content-type']).toBe('application/octet-stream')
      expect(res.headers['content-disposition']).toMatch(/^attachment/)
    })

    it.each([
      ['trashed', { isTrashed: true }],
      ['locked', { visibility: 'locked' as const }],
    ])('stops serving an asset %s later', async (_name, change) => {
      const { friend, clip, videoAsset } = await sharedPair()
      Object.assign(videoAsset, change)
      __resetLiveAssetCacheForTests()
      const video = await t.request(friend, 'GET', clip.url)
      expect(video.statusCode).toBe(503)
      expect(video.headers['cache-control']).toBe('no-store')
      expect((await t.request(friend, 'GET', t.original(clip.key))).statusCode).toBe(503)
      expect((await t.request(friend, 'GET', clip.thumbnailUrl)).statusCode).toBe(200)
    })

    it('falls back when Immich is down', async () => {
      const { friend, clip } = await sharedPair()
      t.state.immich.down = true
      __resetLiveAssetCacheForTests()
      expect((await t.request(friend, 'GET', clip.url)).statusCode).toBe(503)
      expect((await t.request(friend, 'GET', clip.thumbnailUrl)).statusCode).toBe(200)
    })

    it('has no original for an ordinary upload, and needs authentication', async () => {
      const { friend, clip } = await sharedPair()
      await prisma.upload.create({ data: { assetKey: '11111111-1111-1111-1111-111111111111', bound: true } })
      expect((await t.request(friend, 'GET', t.original('11111111-1111-1111-1111-111111111111'))).statusCode).toBe(404)
      expect((await t.request(null, 'GET', t.original(clip.key))).statusCode).toBe(401)
      expect((await t.request(null, 'GET', clip.url)).statusCode).toBe(401)
    })
  })

  it('is not copied into the family upload mirror', async () => {
    const mia = await t.connected()
    const group = await t.family(mia.user)
    const item = await t.shareOne(mia.user, t.photo(mia.userId))
    await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: [item.url] })
    const targets = [{ groupId: group.id, mirrorSince: new Date(0), enabled: true }]
    expect((await qualifyingUploads(targets, await privateUploadKeys())).size).toBe(0)
    await prisma.uploadSource.delete({ where: { assetKey: item.key } })
    expect((await qualifyingUploads(targets, await privateUploadKeys())).size).toBe(1)
  })
})
