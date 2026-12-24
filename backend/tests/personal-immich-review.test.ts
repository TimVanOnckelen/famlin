// Regressions for the security and correctness reviews of issue #660.
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { prisma } from '../src/db.js'
import { uploadsDir } from '../src/config.js'
import * as registry from '../src/services/storage/registry.js'
import { LocalStorageBackend } from '../src/services/storage/local.js'
import { startStorageMigration, storageMigrationSettled } from '../src/services/storage/migration.js'
import { beginRestore, endRestore } from '../src/services/backup/index.js'
import { updateSettings } from '../src/services/settings.js'
import { runExpireStoriesJob } from '../src/jobs/expireStories.js'
import { redactLoggedUrl } from '../src/utils/logRedaction.js'
import { __resetLiveAssetCacheForTests } from '../src/services/personalImmich/live.js'
import { personalImmichTimeouts } from '../src/services/personalImmich/library.js'
import { runPersonalImmichDisconnects } from '../src/services/personalImmich/disconnect.js'
import { safeOriginalName } from '../src/services/personalImmich/keep.js'
import { uploadSourceKey } from '../src/services/uploadSources.js'
import { buildTestApp, createUser } from './helpers.js'
import { personalImmichTest, type TestUser } from './personalImmichShareHelpers.js'

// Only the explicit runs below process disconnects, never the timer.
vi.mock('../src/services/personalImmich/disconnect.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/services/personalImmich/disconnect.js')>()),
  startPersonalImmichDisconnectWorker: () => async () => {},
}))

const defaultTimeouts = { ...personalImmichTimeouts }

describe('My Immich: review regressions', () => {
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
    Object.assign(personalImmichTimeouts, defaultTimeouts)
    endRestore()
    vi.restoreAllMocks()
  })

  type Intercept = (url: URL, init: RequestInit) => Response | Promise<Response | void> | void
  // Runs `intercept` before the fake Immich; a returned Response replaces its own.
  function intercept(hook: Intercept) {
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init = {}) => {
      const replaced = await hook(new URL(String(input)), init)
      return replaced ?? t.state.immich.handle(String(input), init)
    })
  }
  const apiKeyOf = (init: RequestInit) => new Headers(init.headers).get('x-api-key')
  const hang = (init: RequestInit) =>
    new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(new Error('aborted'))))
  const bodyOf = (body: ReadableStream, type: string) => new Response(body, { headers: { 'content-type': type } })
  const stalled = (type = 'image/heic') =>
    bodyOf(new ReadableStream({ start: (c) => c.enqueue(new Uint8Array([1])) }), type)
  function gate() {
    let open!: () => void
    const opened = new Promise<void>((resolve) => (open = resolve))
    return { open, opened }
  }

  const connection = (userId: string) => prisma.userImmichConnection.findUnique({ where: { userId } })
  const state = async (user: TestUser) => (await t.request(user, 'GET', '/api/personal-immich/connection')).json()
  const disconnect = async (user: TestUser, sharedMedia: 'keep' | 'remove') => {
    const res = await t.request(user, 'POST', '/api/personal-immich/connection/disconnect', { sharedMedia })
    expect(res.statusCode, res.body).toBe(200)
  }
  const source = (assetKey: string) => prisma.uploadSource.findUnique({ where: { assetKey } })
  const stored = async (key: string) => !!(await registry.getStorage().stat(key))

  async function posted(count = 2, name = 'Mia') {
    const mia = await t.connected(name)
    const group = await t.family(mia.user, await createUser())
    const assets = Array.from({ length: count }, () => t.photo(mia.userId))
    const items = []
    for (const asset of assets) items.push(await t.shareOne(mia.user, asset))
    const post = await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: items.map((i) => i.url) })
    return { mia, group, assets, items, post }
  }

  it('sends a personal key only with manual redirects, the version lookup included', async () => {
    const mia = await t.connected()
    const asset = t.video(mia.userId)
    const album = t.state.immich.addAlbum(mia.userId, 'A', [asset.id])
    const followed: string[] = []
    intercept((url, init) => {
      if (apiKeyOf(init) === mia.apiKey && init.redirect !== 'manual') followed.push(url.pathname)
    })
    for (const url of ['timeline', 'albums', `albums/${album.id}/photos`]) {
      expect((await t.request(mia.user, 'GET', `/api/personal-immich/${url}`)).statusCode).toBe(200)
    }
    const item = await t.shareOne(mia.user, asset)
    expect((await t.request(mia.user, 'GET', t.original(item.key))).statusCode).toBe(200)
    expect((await t.request(mia.user, 'GET', item.url)).statusCode).toBe(200)
    expect(followed).toEqual([])
  })

  it('binds a key to the address it was tested against, or not at all', async () => {
    const user = await createUser()
    const account = t.state.immich.addUser()
    intercept(async (url) => {
      if (url.pathname.endsWith('/users/me')) await updateSettings({ immichServerUrl: 'http://other.test' })
    })
    const res = await t.request(user, 'PUT', '/api/personal-immich/connection', { apiKey: account.apiKey })
    expect(res.statusCode).toBe(400)
    expect(await connection(user.id)).toBeNull()
  })

  it('does not count unposted shares, and a disconnect deletes them', async () => {
    for (const mode of ['keep', 'remove'] as const) {
      const mia = await t.connected()
      const draft = await t.shareOne(mia.user, t.photo(mia.userId))
      expect((await state(mia.user)).sharedCount).toBe(0)
      await disconnect(mia.user, mode)
      await runPersonalImmichDisconnects()
      expect(await connection(mia.user.id)).toBeNull()
      expect(await prisma.upload.findUnique({ where: { assetKey: draft.key } })).toBeNull()
      expect(await stored(`${draft.key}.jpg`)).toBe(false)
    }
  })

  it('keep: something posted and since removed is not copied, its files stay', async () => {
    const { mia, items, post } = await posted(1)
    await prisma.post.delete({ where: { id: post.id } })
    await disconnect(mia.user, 'keep')
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()
    expect(await source(items[0].key)).toBeNull()
    expect(await stored(`${items[0].key}.jpg`)).toBe(true)
    expect(t.state.immich.requestsWith(mia.apiKey).some((r) => r.path.endsWith('/original'))).toBe(false)
  })

  it('keep: a share posted while an earlier item is being copied is kept too', async () => {
    const { mia, group } = await posted(1)
    const draft = await t.shareOne(mia.user, t.video(mia.userId))
    await disconnect(mia.user, 'keep')
    let done = false
    intercept(async (url) => {
      if (done || !url.pathname.endsWith('/original')) return
      done = true
      await t.post(mia.user, { groupId: group.id, uploadedAssetUrls: [draft.url] })
    })
    await runPersonalImmichDisconnects()
    expect(done).toBe(true)
    expect(await connection(mia.user.id)).toBeNull()
    expect((await source(draft.key))?.keptAt).toBeInstanceOf(Date)
    expect(await stored(`${draft.key}.mp4`)).toBe(true)
  })

  it('two keys for different accounts at once: the second is refused', async () => {
    const user = await createUser()
    const keys = ['A', 'B'].map((name) => t.state.immich.addUser(name).apiKey)
    const both = gate()
    let waiting = 0
    vi.spyOn(prisma.userImmichConnection, 'findUnique').mockImplementation((async (args: never) => {
      const row = await prisma.userImmichConnection.findFirst(args)
      if (++waiting === 2) both.open()
      if (waiting <= 2) await both.opened
      return row
    }) as never)
    const codes = await Promise.all(
      keys.map(async (apiKey) => {
        const res = await t.request(user, 'PUT', '/api/personal-immich/connection', { apiKey })
        return res.statusCode
      })
    )
    expect(codes.sort()).toEqual([200, 409])
  })

  it('remove after a half-finished keep also takes back what that attempt copied', async () => {
    const { mia, assets, items, post } = await posted()
    assets[1].isTrashed = true
    await disconnect(mia.user, 'keep')
    await runPersonalImmichDisconnects()
    expect(await state(mia.user)).toMatchObject({ sharedCount: 2, disconnect: { remaining: 1, failed: 1 } })
    expect((await source(items[0].key))!.keptAt).not.toBeNull()

    // A new key keeps it the same connection.
    const before = (await connection(mia.user.id))!.createdAt
    const res = await t.request(mia.user, 'PUT', '/api/personal-immich/connection', { apiKey: mia.apiKey })
    expect(res.json()).toMatchObject({ status: 'connected', sharedCount: 2 })
    expect((await connection(mia.user.id))!.createdAt).toEqual(before)

    await disconnect(mia.user, 'remove')
    expect((await state(mia.user)).disconnect).toMatchObject({ mode: 'remove', remaining: 2 })
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).uploadedAssetUrls).toEqual([])
    expect(await prisma.upload.count({ where: { assetKey: { in: items.map((i) => i.key) } } })).toBe(0)
  })

  it('remove: a failing item keeps the connection and can be retried', async () => {
    const { mia, items } = await posted()
    const { backend } = registry.getStorageConfiguration().primary
    const remove = backend.delete.bind(backend)
    const failing = vi.spyOn(backend, 'delete').mockImplementation(async (key) => {
      if (key === `${items[0].key}.jpg`) throw new Error('disk')
      return remove(key)
    })
    await disconnect(mia.user, 'remove')
    await runPersonalImmichDisconnects()
    expect(await state(mia.user)).toMatchObject({ status: 'disconnectFailed', disconnect: { remaining: 1, failed: 1 } })
    expect(await source(items[1].key)).toBeNull()

    failing.mockRestore()
    await disconnect(mia.user, 'remove')
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()
    expect(await source(items[0].key)).toBeNull()
  })

  it('remove: a post made while the files were being deleted loses the dead address', async () => {
    const { mia, group, items } = await posted(1)
    const { backend } = registry.getStorageConfiguration().primary
    const remove = backend.delete.bind(backend)
    let late: string | undefined
    vi.spyOn(backend, 'delete').mockImplementation(async (key) => {
      late ??= (
        await prisma.post.create({
          data: { authorId: mia.user.id, groupId: group.id, content: 'late', uploadedAssetUrls: [items[0].url] },
        })
      ).id
      return remove(key)
    })
    await disconnect(mia.user, 'remove')
    await runPersonalImmichDisconnects()
    expect((await prisma.post.findUniqueOrThrow({ where: { id: late } })).uploadedAssetUrls).toEqual([])
  })

  const steal = (userId: string) =>
    prisma.userImmichConnection.update({
      where: { userId },
      data: { disconnectClaimedAt: new Date(Date.now() + 60_000) },
    })

  it('keep: a run that lost its claim stops without writing', async () => {
    const { mia, items } = await posted()
    await disconnect(mia.user, 'keep')
    intercept(async (url) => {
      if (url.pathname.endsWith('/original')) await steal(mia.user.id)
    })
    await runPersonalImmichDisconnects()
    for (const item of items) expect((await source(item.key))!.keptAt).toBeNull()
    expect((await connection(mia.user.id))!.disconnectStatus).toBe('running')
    const originals = t.state.immich.requestsWith(mia.apiKey).filter((r) => r.path.endsWith('/original'))
    expect(originals.length).toBeLessThanOrEqual(1)
  })

  it('remove: a run that lost its claim deletes nothing further', async () => {
    const { mia, items } = await posted()
    await disconnect(mia.user, 'remove')
    const { backend } = registry.getStorageConfiguration().primary
    const remove = backend.delete.bind(backend)
    let stolen = false
    vi.spyOn(backend, 'delete').mockImplementation(async (key) => {
      if (!stolen) {
        stolen = true
        await steal(mia.user.id)
      }
      return remove(key)
    })
    await runPersonalImmichDisconnects()
    expect(await source(items[1].key)).not.toBeNull()
    expect(await stored(`${items[1].key}.jpg`)).toBe(true)
  })

  it('neither starts nor continues while a restore runs', async () => {
    const { mia, items } = await posted()
    await disconnect(mia.user, 'keep')
    expect(beginRestore()).toBe(true)
    await runPersonalImmichDisconnects()
    expect((await connection(mia.user.id))!.disconnectClaimedAt).toBeNull()
    endRestore()

    intercept((url) => {
      if (url.pathname.endsWith('/original')) beginRestore()
    })
    await runPersonalImmichDisconnects()
    for (const item of items) expect((await source(item.key))!.keptAt).toBeNull()
  })

  it('keep: stopped mid-copy, the next start resumes at once', async () => {
    const { mia, items } = await posted()
    await disconnect(mia.user, 'keep')
    const shutdown = new AbortController()
    intercept((url) => {
      if (url.pathname.endsWith('/original')) shutdown.abort()
    })
    await runPersonalImmichDisconnects(shutdown.signal)
    expect(await connection(mia.user.id)).toMatchObject({ disconnectStatus: 'running', disconnectClaimedAt: null })
    expect((await source(items[0].key))!).toMatchObject({ keptAt: null, keepError: null })

    intercept(() => {})
    await runPersonalImmichDisconnects()
    expect(await connection(mia.user.id)).toBeNull()
    for (const item of items) expect((await source(item.key))!.keptAt).not.toBeNull()
  })

  it('keep: the original is findable for deletion before it is written', async () => {
    const { mia, items } = await posted(1)
    const { backend } = registry.getStorageConfiguration().primary
    const put = backend.put.bind(backend)
    let recorded: string | null | undefined
    vi.spyOn(backend, 'put').mockImplementation(async (key, body) => {
      if (key.startsWith('originals/')) {
        recorded = (await prisma.upload.findUnique({ where: { assetKey: items[0].key } }))!.sourceFilename
      }
      return put(key, body)
    })
    await disconnect(mia.user, 'keep')
    await runPersonalImmichDisconnects()
    expect(recorded).toBe(`${items[0].key}/IMG_0001.HEIC`)
  })

  it('one member’s long copy does not hold up another’s', async () => {
    const slow = await posted(1, 'Slow')
    const quick = await posted(1, 'Quick')
    await disconnect(slow.mia.user, 'keep')
    await disconnect(quick.mia.user, 'keep')
    const held = gate()
    intercept(async (url, init) => {
      if (apiKeyOf(init) === slow.mia.apiKey && url.pathname.endsWith('/original')) await held.opened
    })
    const run = runPersonalImmichDisconnects()
    await vi.waitFor(async () => expect(await connection(quick.mia.user.id)).toBeNull(), { timeout: 4000 })
    expect(await connection(slow.mia.user.id)).not.toBeNull()
    held.open()
    await run
    expect(await connection(slow.mia.user.id)).toBeNull()
  })

  it('a share that a disconnect overtakes stores nothing', async () => {
    const { mia } = await posted(1)
    const late = t.photo(mia.userId)
    const held = gate()
    const reached = gate()
    intercept(async (url) => {
      if (url.pathname.endsWith(`${late.id}/thumbnail`)) {
        reached.open()
        await held.opened
      }
    })
    const before = await prisma.upload.count()
    const { backend } = registry.getStorageConfiguration().primary
    const put = vi.spyOn(backend, 'put')
    const pending = t.shareRequest(mia.user, [late.id])
    const response = pending.then((res) => res)
    await reached.opened
    await disconnect(mia.user, 'keep')
    held.open()
    const res = await response
    expect([res.statusCode, res.json().code]).toEqual([409, 'immichDisconnecting'])
    expect(await prisma.upload.count()).toBe(before)
    for (const [key] of put.mock.calls) expect(await stored(key)).toBe(false)
  })

  describe('a shared item whose original was never stored', () => {
    it('expires with its story', async () => {
      const mia = await t.connected()
      const group = await t.family(mia.user)
      const item = await t.shareOne(mia.user, t.photo(mia.userId))
      const res = await t.request(mia.user, 'POST', '/api/stories', { imageUrl: item.url, groupId: group.id })
      expect(res.statusCode, res.body).toBeLessThan(300)
      await runExpireStoriesJob(new Date(Date.now() + 48 * 3600_000))
      expect(await prisma.upload.findUnique({ where: { assetKey: item.key } })).toBeNull()
      expect(await source(item.key)).toBeNull()
      expect(await stored(`${item.key}.jpg`)).toBe(false)
    })

    it('is skipped by the thumbnail backfill', async () => {
      const mia = await t.connected()
      const item = await t.shareOne(mia.user, t.video(mia.userId))
      await registry.getStorage().delete(`${item.key}-thumbnail.jpg`)
      expect((await t.request(mia.user, 'GET', item.thumbnailUrl)).statusCode).toBe(404)
    })

    it('migrates to other storage with what is stored', async () => {
      const mia = await t.connected()
      const item = await t.shareOne(mia.user, t.video(mia.userId))
      const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'famlin-immich-migrate-'))
      const location = (backend: LocalStorageBackend) => ({
        backend,
        location: { driver: 'local' as const, directory: backend.rootDir },
        fingerprint: backend.rootDir,
      })
      const primary = location(new LocalStorageBackend(dir))
      const fallback = location(new LocalStorageBackend(uploadsDir))
      await primary.backend.init()
      vi.spyOn(registry, 'getStorageConfiguration').mockImplementation(() => ({ primary, fallback }))
      await startStorageMigration()
      await storageMigrationSettled()
      await vi.waitFor(async () => {
        const job = await prisma.storageMigration.findFirstOrThrow({ where: { destination: dir } })
        expect(job.status).toBe('verified')
      }, 30_000)
      expect(await primary.backend.stat(`${item.key}-thumbnail.jpg`)).not.toBeNull()
      await fsp.rm(dir, { recursive: true, force: true })
    })
  })

  it('redacts token query values from logged URLs', () => {
    for (const name of ['token', 'downloadToken', '%74oken', 't%6Fke%6E', 'TOKEN']) {
      const logged = redactLoggedUrl(`/uploads/a.jpg?w=1&${name}=s3cret.jwt&x=2`)!
      expect(logged).not.toContain('s3cret')
      expect(logged).toBe(`/uploads/a.jpg?w=1&${name}=[redacted]&x=2`)
    }
    expect(redactLoggedUrl('/api/posts?tokens=3')).toBe('/api/posts?tokens=3')
  })

  it('never lets an odd extension into the storage key', () => {
    expect(safeOriginalName('photo.jpg (1)', 'image/jpeg')).toBe('photo.jpg')
    expect(safeOriginalName('IMG.final version', 'image/heic')).toBe('IMG.heic')
    expect(safeOriginalName('a.jpé')).toBe('a')
    expect(safeOriginalName('', 'video/quicktime')).toBe('original.mov')
    expect(safeOriginalName(`${'x'.repeat(400)}.${'y'.repeat(200)}`)).toHaveLength(100)
    for (const name of ['photo.jpg (1)', 'IMG.final version', 'a.jpé', '', 'é'.repeat(300)]) {
      expect(() => uploadSourceKey(`abc/${safeOriginalName(name)}`)).not.toThrow()
    }
  })

  describe('a stalling Immich', () => {
    const short = () =>
      Object.assign(personalImmichTimeouts, {
        jsonMs: 100,
        previewMs: 100,
        headersMs: 100,
        downloadMs: 1000,
        idleMs: 200,
      })

    it('times out a JSON call and a preview', async () => {
      const mia = await t.connected()
      const asset = t.photo(mia.userId)
      short()
      intercept((_url, init) => hang(init))
      expect((await t.request(mia.user, 'GET', '/api/personal-immich/timeline')).statusCode).toBe(502)
      intercept((url) => (url.pathname.endsWith('/thumbnail') ? stalled('image/jpeg') : undefined))
      expect((await t.shareRequest(mia.user, [asset.id])).statusCode).toBe(502)
    }, 5000)

    it.each([
      ['goes silent', () => stalled()],
      [
        'trickles forever',
        () =>
          bodyOf(
            new ReadableStream({
              async pull(controller) {
                await new Promise((resolve) => setTimeout(resolve, 20))
                controller.enqueue(new Uint8Array([1]))
              },
            }),
            'image/heic'
          ),
      ],
    ])(
      'gives up a keep download that %s',
      async (_name, body) => {
        const { mia, items } = await posted(1)
        await disconnect(mia.user, 'keep')
        short()
        intercept((url) => (url.pathname.endsWith('/original') ? body() : undefined))
        await runPersonalImmichDisconnects()
        expect((await source(items[0].key))!.keepError).toBe('immichUnreachable')
      },
      5000
    )

    it('limits only the wait for a live stream to start', async () => {
      const { mia, items } = await posted(1)
      short()
      intercept((url, init) => (url.pathname.endsWith('/original') ? hang(init) : undefined))
      expect((await t.request(mia.user, 'GET', t.original(items[0].key))).statusCode).toBe(503)

      __resetLiveAssetCacheForTests()
      intercept((url, init) => {
        if (!url.pathname.endsWith('/original')) return
        const slow = new ReadableStream({
          async start(controller) {
            init.signal?.addEventListener('abort', () => controller.error(new Error('aborted')))
            await new Promise((resolve) => setTimeout(resolve, 400))
            controller.enqueue(new TextEncoder().encode('late'))
            controller.close()
          },
        })
        return bodyOf(slow, 'image/heic')
      })
      const res = await t.request(mia.user, 'GET', t.original(items[0].key))
      expect([res.statusCode, res.body]).toEqual([200, 'late'])
    }, 5000)
  })
})
