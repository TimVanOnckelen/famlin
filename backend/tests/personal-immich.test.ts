import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { updateSettings, __resetSettingsCacheForTests } from '../src/services/settings.js'
import { __clearImmichServerVersionCacheForTests } from '../src/services/media/immich.js'
import { __resetIntegrationChecksForTests } from '../src/services/integrations.js'
import { decryptPersonalKey } from '../src/services/personalImmich/crypto.js'
import { getPersonalAsset, parseImmichDuration, isShareableAsset } from '../src/services/personalImmich/library.js'
import { buildTestApp, createUser, authHeader } from './helpers.js'
import { FakeImmich, FAKE_IMMICH_URL } from './personalImmichFake.js'

const SERVER_KEY = 'server-read-key'
const BASE = '/api/personal-immich'

type TestUser = Awaited<ReturnType<typeof createUser>>

describe('My Immich: connect and browse', () => {
  let app: FastifyInstance
  let immich: FakeImmich

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  beforeEach(async () => {
    await prisma.userImmichConnection.deleteMany()
    immich = new FakeImmich()
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => immich.handle(String(input), init))
    __resetSettingsCacheForTests()
    __clearImmichServerVersionCacheForTests()
    __resetIntegrationChecksForTests()
    await updateSettings({
      immichServerUrl: FAKE_IMMICH_URL,
      immichApiKey: SERVER_KEY,
      immichPersonalEnabled: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const call = (user: TestUser, method: 'GET' | 'PUT' | 'POST', url: string, payload?: object) =>
    app.inject({ method, url: `${BASE}${url}`, headers: authHeader(user), payload })

  async function connected(name = 'Mia') {
    const user = await createUser({ name })
    const account = immich.addUser(name)
    const res = await call(user, 'PUT', '/connection', { apiKey: account.apiKey })
    expect(res.statusCode).toBe(200)
    return { user, ...account }
  }

  const mediaToken = async (headers: Record<string, string>) =>
    (await app.inject({ method: 'GET', url: '/api/uploads/media-token', headers })).json().token as string

  async function pat(user: TestUser, adminAccess = false) {
    const res = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(user),
      payload: { name: 'script', adminAccess },
    })
    return { authorization: `Bearer ${res.json().token}` }
  }

  async function allIds(user: TestUser, url: string, take: number) {
    const ids: string[] = []
    let cursor: string | null = null
    do {
      const res = await call(user, 'GET', `${url}?take=${take}${cursor ? `&cursor=${cursor}` : ''}`)
      expect(res.statusCode).toBe(200)
      const page = res.json()
      expect(page.items.length).toBeLessThanOrEqual(take)
      ids.push(...page.items.map((i: { assetId: string }) => i.assetId))
      cursor = page.nextCursor
    } while (cursor)
    return ids
  }

  it('is off by default', async () => {
    await prisma.setting.deleteMany({ where: { key: 'immichPersonalEnabled' } })
    __resetSettingsCacheForTests()
    const user = await createUser()
    const { apiKey } = immich.addUser()

    const status = await call(user, 'GET', '/connection')
    expect(status.json()).toMatchObject({ enabled: false, status: 'disconnected' })

    for (const res of [
      await call(user, 'PUT', '/connection', { apiKey }),
      await call(user, 'POST', '/connection/test', { apiKey }),
      await call(user, 'GET', '/timeline'),
      await call(user, 'GET', '/albums'),
      await call(user, 'GET', `/albums/${immich.addAlbum('x', 'y').id}/photos`),
      await call(user, 'GET', `/assets/${immich.addAsset('x').id}/thumbnail.jpg`),
    ]) {
      expect(res.statusCode).toBe(403)
      expect(res.json().code).toBe('personalImmichDisabled')
    }
    expect(immich.log).toHaveLength(0)
  })

  it('refuses API tokens everywhere, and media tokens they minted', async () => {
    const { user, userId } = await connected()
    const asset = immich.addAsset(userId)
    const admin = await createUser({ isAdmin: true })
    const tokenHeaders = [await pat(user), await pat(admin, true)]

    for (const headers of tokenHeaders) {
      for (const [method, url] of [
        ['GET', '/connection'],
        ['PUT', '/connection'],
        ['POST', '/connection/test'],
        ['GET', '/timeline'],
        ['GET', '/albums'],
        ['GET', `/albums/${asset.id}/photos`],
        ['GET', `/assets/${asset.id}/thumbnail.jpg`],
        ['GET', `/assets/${asset.id}/preview.jpg`],
        ['GET', `/assets/${asset.id}/video.mp4`],
      ] as const) {
        const res = await app.inject({ method, url: `${BASE}${url}`, headers, payload: { apiKey: 'x' } })
        expect(res.statusCode, `${method} ${url}`).toBe(403)
      }
    }

    const url = `${BASE}/assets/${asset.id}/thumbnail.jpg`
    const minted = await mediaToken(tokenHeaders[0])
    expect((await app.inject({ url: `${url}?token=${minted}` })).statusCode).toBe(403)
    const session = await mediaToken(authHeader(user))
    expect((await app.inject({ url: `${url}?token=${session}` })).statusCode).toBe(200)
    expect((await app.inject({ url })).statusCode).toBe(401)
    // The PAT-minted token still reads ordinary media.
    expect((await app.inject({ url: `/uploads/nothing.jpg?token=${minted}` })).statusCode).toBe(404)
  })

  it('only ever uses the caller’s own key, never the server key, also for admins', async () => {
    const owner = await connected('Owner')
    const other = await connected('Other')
    const admin = await createUser({ isAdmin: true })
    const asset = immich.addAsset(owner.userId)
    immich.log = []

    const url = `/assets/${asset.id}/preview.jpg`
    expect((await call(owner.user, 'GET', url)).body).toBe(`preview-${asset.id}`)
    expect((await call(other.user, 'GET', url)).statusCode).toBe(404)
    const adminRes = await call(admin, 'GET', url)
    expect(adminRes.json().code).toBe('immichNotConnected')

    expect(immich.log.map((l) => l.apiKey)).toEqual([owner.apiKey, other.apiKey])
    await call(owner.user, 'GET', '/timeline')
    await call(owner.user, 'GET', '/albums')
    expect(immich.requestsWith(SERVER_KEY)).toHaveLength(0)
  })

  it('never returns a key, and stores only ciphertext bound to its owner', async () => {
    const { user, apiKey } = await connected()
    const admin = await createUser({ isAdmin: true })

    const status = await call(user, 'GET', '/connection')
    expect(status.json()).toEqual({
      enabled: true,
      ssoAvailable: false,
      status: 'connected',
      account: { name: 'Mia', email: expect.any(String) },
      keyPreview: apiKey.slice(-4),
      sharedCount: 0,
      disconnect: null,
    })
    const responses = [
      status.body,
      (await call(user, 'POST', '/connection/test', { apiKey })).body,
      (await app.inject({ url: '/api/admin/settings', headers: authHeader(admin) })).body,
      (await app.inject({ url: '/api/admin/users', headers: authHeader(admin) })).body,
      (await app.inject({ url: '/api/auth/me', headers: authHeader(user) })).body,
    ]
    for (const body of responses) expect(body).not.toContain(apiKey)

    const row = await prisma.userImmichConnection.findUniqueOrThrow({ where: { userId: user.id } })
    expect(row.encryptedApiKey).not.toContain(apiKey)
    expect(decryptPersonalKey(row.encryptedApiKey!, user.id)).toBe(apiKey)
    expect(decryptPersonalKey(row.encryptedApiKey!, admin.id)).toBeNull()
  })

  it('reports why a key can’t be used', async () => {
    const user = await createUser()
    const restricted = immich.addUser('R', ['user.read', 'asset.read', 'asset.view'])

    const test = await call(user, 'POST', '/connection/test', { apiKey: restricted.apiKey })
    expect(test.statusCode).toBe(200)
    expect(test.json()).toEqual({
      ok: false,
      error: 'missingPermissions',
      missing: ['asset.download', 'album.read'],
    })
    const put = await call(user, 'PUT', '/connection', { apiKey: restricted.apiKey })
    expect(put.statusCode).toBe(400)
    expect(put.json()).toMatchObject({ code: 'immichMissingPermissions', missing: ['asset.download', 'album.read'] })

    const bad = await call(user, 'PUT', '/connection', { apiKey: 'nope' })
    expect([bad.statusCode, bad.json().code]).toEqual([400, 'immichUnauthorized'])
    immich.down = true
    const down = await call(user, 'PUT', '/connection', { apiKey: restricted.apiKey })
    expect([down.statusCode, down.json().code]).toEqual([400, 'immichUnreachable'])
    expect(await prisma.userImmichConnection.count()).toBe(0)

    immich.down = false
    const all = immich.addUser('All', ['all'])
    expect((await call(user, 'PUT', '/connection', { apiKey: all.apiKey })).statusCode).toBe(200)
  })

  it('asks to reconnect once the key is revoked, and clears that again', async () => {
    const { user, userId, apiKey } = await connected()
    immich.revokeKey(apiKey)

    const res = await call(user, 'GET', '/timeline')
    expect([res.statusCode, res.json().code]).toEqual([409, 'immichReconnect'])
    expect((await call(user, 'GET', '/connection')).json().status).toBe('reconnect')

    const put = await call(user, 'PUT', '/connection', { apiKey: immich.addKey(userId) })
    expect(put.json().status).toBe('connected')

    // A key that starts working again clears the state by itself.
    await prisma.userImmichConnection.update({ where: { userId: user.id }, data: { lastError: 'unauthorized' } })
    expect((await call(user, 'GET', '/timeline')).statusCode).toBe(200)
    expect((await call(user, 'GET', '/connection')).json().status).toBe('connected')

    immich.down = true
    const down = await call(user, 'GET', '/albums')
    expect([down.statusCode, down.json().code]).toEqual([502, 'immichUnreachable'])
  })

  it('refuses another account and a running disconnect, and cancels a failed one', async () => {
    const { user, userId } = await connected()
    const stranger = immich.addUser('Stranger')

    const mismatch = await call(user, 'PUT', '/connection', { apiKey: stranger.apiKey })
    expect([mismatch.statusCode, mismatch.json().code]).toEqual([409, 'immichAccountMismatch'])

    const set = (disconnectStatus: string) =>
      prisma.userImmichConnection.update({
        where: { userId: user.id },
        data: { disconnectStatus, disconnectMode: 'keep' },
      })
    await set('running')
    expect((await call(user, 'GET', '/connection')).json()).toMatchObject({
      status: 'disconnecting',
      disconnect: { mode: 'keep', remaining: 0, failed: 0 },
    })
    const running = await call(user, 'PUT', '/connection', { apiKey: immich.addKey(userId) })
    expect([running.statusCode, running.json().code]).toEqual([409, 'immichDisconnecting'])

    await set('failed')
    expect((await call(user, 'GET', '/connection')).json().status).toBe('disconnectFailed')
    const put = await call(user, 'PUT', '/connection', { apiKey: immich.addKey(userId) })
    expect(put.json()).toMatchObject({ status: 'connected', disconnect: null })
  })

  it('shows only the own, visible timeline and pages through all of it', async () => {
    const { user, userId } = await connected()
    const partner = immich.addUser('Partner')
    immich.sharePartner(partner.userId, userId)

    const expected: string[] = []
    // Enough hidden items that several upstream pages are needed for one page.
    for (let i = 0; i < 700; i++) {
      if (i % 7 === 0) expected.push(immich.addAsset(userId).id)
      else immich.addAsset(partner.userId)
    }
    immich.addAsset(userId, { visibility: 'archive' })
    immich.addAsset(userId, { isTrashed: true })
    immich.addAsset(userId, { visibility: 'locked' })
    immich.addAsset(userId, { visibility: 'hidden' })
    expected.reverse()

    expect(await allIds(user, '/timeline', 9)).toEqual(expected)
    // Also when Immich itself ignores the visibility filter.
    immich.ignoreSearchFilters = true
    expect(await allIds(user, '/timeline', 100)).toEqual(expected)

    const bad = await call(user, 'GET', '/timeline?cursor=nonsense')
    expect(bad.statusCode).toBe(400)
  })

  it('describes photos and videos, and filters favorites', async () => {
    const { user, userId } = await connected()
    const video = immich.addAsset(userId, { type: 'VIDEO', duration: '0:01:02.50000', isFavorite: true })
    immich.addAsset(userId)

    const res = await call(user, 'GET', '/timeline?favorites=true')
    expect(res.json().items).toEqual([
      {
        assetId: video.id,
        type: 'VIDEO',
        takenAt: video.takenAt,
        width: 4000,
        height: 3000,
        durationSeconds: 62.5,
        thumbnailUrl: `${BASE}/assets/${video.id}/thumbnail.jpg`,
        previewUrl: `${BASE}/assets/${video.id}/preview.jpg`,
        videoUrl: `${BASE}/assets/${video.id}/video.mp4`,
      },
    ])
    expect((await call(user, 'GET', '/timeline')).json().items).toHaveLength(2)
  })

  it('parses both duration formats and decides what may be shared', async () => {
    expect(parseImmichDuration(5500)).toBe(5.5)
    expect(parseImmichDuration('1:00:01.000000')).toBe(3601)
    expect(parseImmichDuration('0:00:00.00000')).toBeNull()
    expect(parseImmichDuration(null)).toBeNull()

    const { userId, apiKey } = immich.addUser()
    const creds = { serverUrl: FAKE_IMMICH_URL, apiKey }
    const share = async (extra: object) =>
      isShareableAsset((await getPersonalAsset(creds, immich.addAsset(userId, extra).id))!)
    expect(await share({})).toBe(true)
    expect(await share({ visibility: 'archive' })).toBe(true)
    expect(await share({ visibility: 'locked' })).toBe(false)
    expect(await share({ visibility: 'hidden' })).toBe(false)
    expect(await share({ isTrashed: true })).toBe(false)
    expect(await getPersonalAsset(creds, immich.addAsset('someone-else').id)).toBeNull()
    expect(await getPersonalAsset(creds, '../users/me')).toBeNull()
  })

  it.each([
    ['4.0', { major: 4, minor: 0, patch: 0 }, false],
    ['2.x', { major: 2, minor: 1, patch: 0 }, true],
    ['1.140', { major: 1, minor: 140, patch: 0 }, false],
  ])('lists own and shared albums and their photos on Immich %s', async (_name, version, hasAssets) => {
    immich.version = version
    immich.albumResponseHasAssets = hasAssets
    const { user, userId } = await connected()
    const friend = immich.addUser('Friend')

    const own = immich.addAsset(userId, { visibility: 'archive' })
    const theirs = immich.addAsset(friend.userId)
    const hidden = [
      immich.addAsset(friend.userId, { isTrashed: true }),
      immich.addAsset(friend.userId, { visibility: 'locked' }),
      immich.addAsset(userId, { visibility: 'hidden' }),
    ]
    const mine = immich.addAlbum(userId, 'Mine', [own.id])
    const shared = immich.addAlbum(friend.userId, 'Theirs', [own.id, theirs.id, ...hidden.map((a) => a.id)], [userId])
    const secret = immich.addAlbum(friend.userId, 'Secret', [theirs.id])

    const albums = (await call(user, 'GET', '/albums')).json()
    expect(albums).toHaveLength(2)
    expect(albums).toEqual(
      expect.arrayContaining([
        {
          id: mine.id,
          name: 'Mine',
          assetCount: 1,
          sharedWithMe: false,
          thumbnailUrl: `${BASE}/assets/${own.id}/thumbnail.jpg`,
        },
        expect.objectContaining({ id: shared.id, sharedWithMe: true }),
      ])
    )

    expect(await allIds(user, `/albums/${shared.id}/photos`, 1)).toEqual([theirs.id, own.id])

    immich.log = []
    expect((await call(user, 'GET', `/albums/${secret.id}/photos`)).statusCode).toBe(404)
    // Nothing is searched in an unreadable album.
    expect(immich.log.map((l) => l.path)).toEqual([`/albums/${secret.id}`])
    expect((await call(user, 'GET', '/albums/nope/photos')).statusCode).toBe(404)
  })

  it('proxies renditions privately, with ranges for video and only media types', async () => {
    const { user, userId } = await connected()
    const video = immich.addAsset(userId, { type: 'VIDEO', playback: Buffer.from('0123456789') })
    const url = `${BASE}/assets/${video.id}`

    const thumb = await app.inject({ url: `${url}/thumbnail.jpg`, headers: authHeader(user) })
    expect(thumb.headers).toMatchObject({
      'content-type': 'image/jpeg',
      'cache-control': 'private, max-age=86400',
      'x-content-type-options': 'nosniff',
    })

    const part = await app.inject({
      url: `${url}/video.mp4`,
      headers: { ...authHeader(user), range: 'bytes=2-5' },
    })
    expect(part.statusCode).toBe(206)
    expect(part.headers).toMatchObject({ 'content-range': 'bytes 2-5/10', 'content-type': 'video/mp4' })
    expect(part.body).toBe('2345')

    immich.redirects.set(`/assets/${video.id}/thumbnail`, 'http://evil.test/api/steal')
    immich.log = []
    const redirected = await app.inject({ url: `${url}/preview.jpg`, headers: authHeader(user) })
    expect(redirected.statusCode).toBe(502)
    expect(immich.log.every((l) => l.url.startsWith(`${FAKE_IMMICH_URL}/`))).toBe(true)

    immich.redirects.set(`/assets/${video.id}/thumbnail`, `/api/assets/${video.id}/original`)
    // The original is a video, which the image route won't pass on.
    const original = await app.inject({ url: `${url}/preview.jpg`, headers: authHeader(user) })
    expect(original.statusCode).toBe(404)
    expect((await app.inject({ url: `${url}/original.mov`, headers: authHeader(user) })).statusCode).toBe(404)
  })

  it('stops browsing while the admin switch is off but keeps the connection', async () => {
    const { user } = await connected()
    await updateSettings({ immichPersonalEnabled: false })

    expect((await call(user, 'GET', '/timeline')).statusCode).toBe(403)
    expect((await call(user, 'GET', '/connection')).json()).toMatchObject({ enabled: false, status: 'connected' })
  })

  it('forgets every key when the server address changes, not for a trailing slash', async () => {
    const { user } = await connected()
    const admin = await createUser({ isAdmin: true })
    const patch = (payload: object) =>
      app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: authHeader(admin), payload })

    expect((await patch({ immichServerUrl: `${FAKE_IMMICH_URL}/` })).statusCode).toBe(200)
    expect(await prisma.userImmichConnection.count()).toBe(1)

    expect((await patch({ immichServerUrl: 'http://other.test' })).statusCode).toBe(200)
    expect(await prisma.userImmichConnection.count()).toBe(0)
    expect((await call(user, 'GET', '/connection')).json().status).toBe('disconnected')

    await patch({ immichServerUrl: FAKE_IMMICH_URL })
    await connected('Again')
    await patch({ immichServerUrl: '' })
    expect(await prisma.userImmichConnection.count()).toBe(0)
  })

  it('works with only a URL, and tells the admin how many are connected', async () => {
    const admin = await createUser({ isAdmin: true })
    const patch = await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: authHeader(admin),
      payload: { immichApiKey: null, immichPersonalEnabled: true },
    })
    expect(patch.json()).toMatchObject({ immichPersonalEnabled: true, immichApiKeySet: false })
    await connected()
    immich.log = []

    const res = await app.inject({ url: '/api/admin/integrations?check=1', headers: authHeader(admin) })
    const summary = res.json().integrations.find((i: { id: string }) => i.id === 'immich')
    expect(summary).toMatchObject({ configured: true, personal: { enabled: true, connected: 1 } })
    expect(summary.check).toEqual({ configured: true, ok: true })
    expect(immich.log.every((l) => l.apiKey === null)).toBe(true)
  })
})
