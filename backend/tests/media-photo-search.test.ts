import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'crypto'
import { prisma } from '../src/db.js'
import { updateSettings } from '../src/services/settings.js'
import { __registerMediaProviderForTests, __unregisterMediaProviderForTests } from '../src/services/media/registry.js'
import { __clearPhotoSearchCacheForTests } from '../src/services/media/photoSearch.js'
import { __clearImmichServerVersionCacheForTests } from '../src/services/media/immich.js'
import { MediaProviderError } from '../src/services/media/types.js'
import type { MediaProvider, MediaAssetSummary } from '../src/services/media/types.js'
import { buildTestApp, createUser, createGroupWithMember, addMember, createPost, authHeader } from './helpers.js'

// Smart photo search (issue #421). The Immich half runs the REAL immich
// provider against a stubbed global fetch, so the security post-filter is
// exercised end to end: Immich's smart search is made to return assets from
// other families' albums and from the account's own library, and none of
// them may come back.

interface ImmichItem {
  id: string
  type: 'IMAGE' | 'VIDEO'
  width: number
  height: number
  fileCreatedAt: string
}

const item = (id: string, type: 'IMAGE' | 'VIDEO' = 'IMAGE'): ImmichItem => ({
  id,
  type,
  width: 10,
  height: 10,
  fileCreatedAt: '2024-01-01T00:00:00.000Z',
})

type Version = { major: number; minor: number; patch: number }

interface FakeImmich {
  // GET /server/version; null = the endpoint 404s (a very old Immich).
  version: Version | null
  versionCalls: number
  // Album id -> asset ids actually in it (what isAssetInAlbum reads).
  albums: Map<string, string[]>
  // Album id (or 'unscoped') -> what POST /search/smart answers, in order.
  // A structured (>= 3.2) request with several album ids answers 'any' when
  // set, else the listed albums' answers concatenated in request order.
  smart: Map<string, ImmichItem[]>
  smartDisabled?: boolean
  failSmartFor?: Set<string>
  // Album ids the key can't read: Immich >= 3.2 access-checks every id.
  inaccessible?: Set<string>
  smartBodies: Array<Record<string, unknown>>
}

const DEPRECATED_FLAT_FIELDS = ['page', 'albumIds', 'personIds', 'type']

function mockImmich(state: FakeImmich) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    const path = url.replace('http://immich.local/api', '')
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })

    if (path === '/server/version') {
      state.versionCalls++
      if (!state.version) return json({ message: 'Cannot GET /api/server/version' }, 404)
      return json({ ...state.version, prerelease: null })
    }
    if (path === '/search/metadata') {
      const albumId = (body.albumIds as string[] | undefined)?.[0] ?? ''
      const ids = state.albums.get(albumId) ?? []
      return json({ assets: { items: ids.map((id) => item(id)), nextPage: null } })
    }
    if (path === '/search/smart') {
      state.smartBodies.push(body)
      if (state.smartDisabled) {
        return json({ message: 'Smart search is not enabled', error: 'Bad Request', statusCode: 400 }, 400)
      }
      const v = state.version!
      const structured = body.filter !== undefined || body.cursor !== undefined
      if (structured) {
        if (v.major < 3 || (v.major === 3 && v.minor < 2)) throw new Error('structured search sent to an old Immich')
        const mixed = DEPRECATED_FLAT_FIELDS.filter((f) => body[f] !== undefined)
        if (mixed.length > 0) return json({ message: `Deprecated field ${mixed[0]} cannot be combined` }, 400)
        const ids = ((body.filter as { albumIds?: { any?: string[] } })?.albumIds?.any ?? []) as string[]
        if (ids.some((id) => state.inaccessible?.has(id))) {
          return json({ message: 'Not found or no album.read access' }, 400)
        }
        if (ids.some((id) => state.failSmartFor?.has(id))) return json({ message: 'boom' }, 500)
        const all = (ids.length > 1 && state.smart.get('any')) || ids.flatMap((id) => state.smart.get(id) ?? [])
        const size = Number(body.size ?? 100)
        // 3.2–3.x: one page, no cursor. 4.x: an opaque cursor.
        const offset = v.major >= 4 && typeof body.cursor === 'string' ? Number(body.cursor) : 0
        const items = all.slice(offset, offset + size)
        const more = v.major >= 4 && offset + size < all.length
        return json({ assets: { items, nextCursor: more ? String(offset + size) : null, nextPage: null } })
      }
      const albumIds = body.albumIds as string[] | undefined
      const key = albumIds?.[0] ?? 'unscoped'
      if (state.failSmartFor?.has(key)) return json({ message: 'boom' }, 500)
      const all = state.smart.get(key) ?? []
      const page = Number(body.page ?? 1)
      const size = Number(body.size ?? 100)
      const items = all.slice((page - 1) * size, page * size)
      return json({ assets: { items, nextPage: page * size < all.length ? String(page + 1) : null } })
    }
    return json({ message: 'unexpected' }, 404)
  })
}

const V3_2: Version = { major: 3, minor: 2, patch: 0 }
const V4: Version = { major: 4, minor: 0, patch: 0 }
const V2: Version = { major: 2, minor: 0, patch: 0 }

function newState(version: Version | null = V3_2): FakeImmich {
  return { version, versionCalls: 0, albums: new Map(), smart: new Map(), smartBodies: [] }
}

async function linkImmichAlbum(groupId: string, externalAlbumId = randomUUID(), albumName = 'Family photos') {
  return prisma.mediaAlbumLink.create({ data: { groupId, provider: 'immich', externalAlbumId, albumName } })
}

// A fake provider for the person filter / circle enrichment cases.
function makeFakeProvider(id: string, overrides: Partial<MediaProvider> = {}): MediaProvider {
  return {
    id,
    async isConfigured() {
      return true
    },
    isValidAlbumId() {
      return true
    },
    async listAlbums() {
      return []
    },
    async getAlbumInfo() {
      return { assetCount: 0 }
    },
    async listAlbumAssets() {
      return []
    },
    async isAssetInAlbum() {
      return true
    },
    async streamAsset() {},
    async readAsset() {
      throw new Error('unused')
    },
    ...overrides,
  }
}

const summary = (id: string): MediaAssetSummary => ({
  id,
  type: 'IMAGE',
  width: 1,
  height: 1,
  originalExt: 'jpg',
  takenAt: '2024-01-01T00:00:00.000Z',
})

type SearchBody = {
  items: Array<
    { id: string; assetId?: string; linkId?: string; postId?: string; postAssetUrl?: string } & Record<string, unknown>
  >
  nextCursor: string | null
  searchable: boolean
}

describe('GET /api/media/groups/:groupId/search', () => {
  let app: FastifyInstance
  let fetchMock: ReturnType<typeof mockImmich> | null = null
  const FAKE = 'fake-photo-search-provider'

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  afterEach(async () => {
    fetchMock?.mockRestore()
    fetchMock = null
    __unregisterMediaProviderForTests(FAKE)
    __clearPhotoSearchCacheForTests()
    __clearImmichServerVersionCacheForTests()
    vi.restoreAllMocks()
    await updateSettings({ immichServerUrl: '', immichApiKey: '' })
  })

  async function configureImmich(state: FakeImmich) {
    await updateSettings({ immichServerUrl: 'http://immich.local', immichApiKey: 'test-key' })
    fetchMock = mockImmich(state)
  }

  const search = (groupId: string, query: string, user: Parameters<typeof authHeader>[0]) =>
    app.inject({ method: 'GET', url: `/api/media/groups/${groupId}/search?${query}`, headers: authHeader(user) })

  it('403s for a non-member before searching', async () => {
    const member = await createUser()
    const outsider = await createUser()
    const group = await createGroupWithMember(member)
    const state = newState()
    await configureImmich(state)
    await linkImmichAlbum(group.id)

    const res = await search(group.id, 'q=beach', outsider)
    expect(res.statusCode).toBe(403)
    expect(state.smartBodies).toHaveLength(0)
  })

  it('validates q and take', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    for (const query of ['', 'q=', 'q=%20%20', `q=${'a'.repeat(201)}`, 'q=beach&take=101', 'q=beach&take=0']) {
      const res = await search(group.id, query, member)
      expect(res.statusCode, query).toBe(400)
    }
  })

  it('reports searchable:false with no linked album', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    const res = await search(group.id, 'q=beach', member)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ items: [], nextCursor: null, searchable: false })
  })

  it('reports searchable:false when only a local album is linked', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    await prisma.mediaAlbumLink.create({
      data: { groupId: group.id, provider: 'local', externalAlbumId: 'holidays', albumName: 'Holidays' },
    })
    const res = await search(group.id, 'q=beach', member)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toEqual({ items: [], nextCursor: null, searchable: false })
  })

  describe('Immich >= 3.2 (structured filter, every linked album in one request)', () => {
    it("searches all linked albums at once and never returns another family's or a library asset", async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      const otherMember = await createUser()
      const otherGroup = await createGroupWithMember(otherMember)

      const x = await linkImmichAlbum(group.id, randomUUID(), 'X')
      const y = await linkImmichAlbum(group.id, randomUUID(), 'Y')
      await prisma.mediaAlbumLink.update({ where: { id: x.id }, data: { createdAt: new Date('2020-01-01T00:00:00Z') } })
      await prisma.mediaAlbumLink.update({ where: { id: y.id }, data: { createdAt: new Date('2021-01-01T00:00:00Z') } })
      const theirs = await linkImmichAlbum(otherGroup.id)
      const [x1, y1, both, b1, lib] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]

      const state = newState(V3_2)
      state.albums.set(x.externalAlbumId, [x1, both])
      state.albums.set(y.externalAlbumId, [y1, both])
      state.albums.set(theirs.externalAlbumId, [b1])
      // A misbehaving answer: everything the key can read, in relevance order.
      state.smart.set('any', [
        item(b1),
        item(y1),
        item(lib),
        item(both),
        item(x1, 'VIDEO'),
        { ...item('../etc'), id: '../etc' },
      ])
      await configureImmich(state)

      const res = await search(group.id, 'q=Beach', member)
      expect(res.statusCode).toBe(200)
      const body = res.json() as SearchBody
      expect(body.searchable).toBe(true)
      // True relevance order across albums; each item under the first link
      // (in link order) it really belongs to.
      expect(body.items.map((i) => [i.linkId, i.assetId])).toEqual([
        [y.id, y1],
        [x.id, both],
        [x.id, x1],
      ])
      expect(body.items[0]).toMatchObject({
        id: `album:${y.id}:${y1}`,
        source: 'album',
        albumName: 'Y',
        thumbnailUrl: `/api/media/assets/${y.id}/${y1}/thumbnail.jpg`,
        previewUrl: `/api/media/assets/${y.id}/${y1}/preview.jpg`,
        originalUrl: `/api/media/assets/${y.id}/${y1}/original.jpg`,
        takenAt: '2024-01-01T00:00:00.000Z',
      })
      expect(body.items[2]).toMatchObject({
        type: 'VIDEO',
        originalUrl: `/api/media/assets/${x.id}/${x1}/original.mp4`,
      })
      expect(JSON.stringify(body)).not.toContain(b1)
      expect(JSON.stringify(body)).not.toContain(lib)

      // One request, the structured shape only (no deprecated flat fields).
      expect(state.smartBodies).toHaveLength(1)
      expect(state.smartBodies[0]).toEqual({
        query: 'beach',
        size: 250,
        filter: { albumIds: { any: [x.externalAlbumId, y.externalAlbumId] }, trashedAt: { eq: null } },
      })
    })

    it('follows the 4.x nextCursor, and stops after one page on 3.x', async () => {
      for (const version of [V4, V3_2]) {
        const member = await createUser()
        const group = await createGroupWithMember(member)
        const ours = await linkImmichAlbum(group.id)
        const a1 = randomUUID()
        const library = Array.from({ length: 250 }, () => item(randomUUID()))

        const state = newState(version)
        state.albums.set(ours.externalAlbumId, [a1])
        state.smart.set(ours.externalAlbumId, [...library, item(a1)])
        await configureImmich(state)

        const body = (await search(group.id, 'q=beach', member)).json() as SearchBody
        if (version === V4) {
          expect(body.items.map((i) => i.assetId)).toEqual([a1])
          expect(state.smartBodies).toHaveLength(2)
          expect(state.smartBodies[0].cursor).toBeUndefined()
          expect(state.smartBodies[1]).toMatchObject({
            cursor: '250',
            filter: { albumIds: { any: [ours.externalAlbumId] } },
          })
        } else {
          expect(body.items).toEqual([])
          expect(state.smartBodies).toHaveLength(1)
        }
        fetchMock?.mockRestore()
        __clearPhotoSearchCacheForTests()
        __clearImmichServerVersionCacheForTests()
      }
    })

    it('retries album by album when one linked album is unreadable', async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      const good = await linkImmichAlbum(group.id)
      const gone = await linkImmichAlbum(group.id)
      const a1 = randomUUID()

      const state = newState(V3_2)
      state.albums.set(good.externalAlbumId, [a1])
      state.smart.set(good.externalAlbumId, [item(a1)])
      state.inaccessible = new Set([gone.externalAlbumId])
      await configureImmich(state)

      const body = (await search(group.id, 'q=beach', member)).json() as SearchBody
      expect(body.items.map((i) => i.assetId)).toEqual([a1])
      // Combined request, then one per album.
      expect(state.smartBodies).toHaveLength(3)
    })
  })

  describe('Immich 1.135 – 3.1 (flat albumIds, one album per request)', () => {
    it("never returns another family's album asset or a library asset outside every linked album", async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      const otherMember = await createUser()
      const otherGroup = await createGroupWithMember(otherMember)

      const ours = await linkImmichAlbum(group.id)
      const theirs = await linkImmichAlbum(otherGroup.id)
      const [a1, a2, b1, lib] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]

      const state = newState(V2)
      state.albums.set(ours.externalAlbumId, [a1, a2])
      state.albums.set(theirs.externalAlbumId, [b1])
      state.smart.set(ours.externalAlbumId, [
        item(b1),
        item(a2),
        item(lib),
        item(a1),
        { ...item('../etc'), id: '../etc' },
      ])
      await configureImmich(state)

      const res = await search(group.id, 'q=beach', member)
      expect(res.statusCode).toBe(200)
      const body = res.json() as SearchBody
      expect(body.searchable).toBe(true)
      expect(body.items.map((i) => i.assetId)).toEqual([a2, a1])
      expect(JSON.stringify(body)).not.toContain(b1)
      expect(JSON.stringify(body)).not.toContain(lib)
      expect(state.smartBodies[0]).toEqual({ query: 'beach', page: 1, size: 100, albumIds: [ours.externalAlbumId] })
    })

    it('interleaves several linked albums round-robin', async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      const x = await linkImmichAlbum(group.id, randomUUID(), 'X')
      const y = await linkImmichAlbum(group.id, randomUUID(), 'Y')
      // Albums take turns in link order (oldest link first).
      await prisma.mediaAlbumLink.update({ where: { id: x.id }, data: { createdAt: new Date('2020-01-01T00:00:00Z') } })
      await prisma.mediaAlbumLink.update({ where: { id: y.id }, data: { createdAt: new Date('2021-01-01T00:00:00Z') } })
      const [x1, x2, x3, y1] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]

      const state = newState({ major: 1, minor: 135, patch: 0 })
      state.albums.set(x.externalAlbumId, [x1, x2, x3])
      state.albums.set(y.externalAlbumId, [y1])
      state.smart.set(x.externalAlbumId, [item(x1), item(x2), item(x3)])
      state.smart.set(y.externalAlbumId, [item(y1)])
      await configureImmich(state)

      const body = (await search(group.id, 'q=beach', member)).json() as SearchBody
      expect(body.items.map((i) => i.assetId)).toEqual([x1, y1, x2, x3])
      expect(state.smartBodies.map((b) => b.albumIds)).toEqual(
        expect.arrayContaining([[x.externalAlbumId], [y.externalAlbumId]])
      )
      expect(state.smartBodies.every((b) => b.filter === undefined)).toBe(true)
    })
  })

  it('reports searchable:false on Immich < 1.135 without searching', async () => {
    for (const version of [{ major: 1, minor: 134, patch: 9 }, null]) {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      await linkImmichAlbum(group.id)
      const state = newState(version)
      await configureImmich(state)

      const res = await search(group.id, 'q=beach', member)
      expect(res.statusCode).toBe(200)
      expect(res.json()).toEqual({ items: [], nextCursor: null, searchable: false })
      expect(state.smartBodies).toHaveLength(0)
      fetchMock?.mockRestore()
      __clearPhotoSearchCacheForTests()
      __clearImmichServerVersionCacheForTests()
    }
  })

  it('caches the Immich server version', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    await linkImmichAlbum(group.id)
    const state = newState(V3_2)
    await configureImmich(state)

    await search(group.id, 'q=beach', member)
    await search(group.id, 'q=cake', member)
    expect(state.smartBodies).toHaveLength(2)
    expect(state.versionCalls).toBe(1)
  })

  it('maps "smart search is not enabled" to its own error without leaking Immich text', async () => {
    for (const version of [V3_2, V2]) {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      await linkImmichAlbum(group.id)
      const state = newState(version)
      state.smartDisabled = true
      await configureImmich(state)

      const res = await search(group.id, 'q=beach', member)
      expect(res.statusCode).toBe(503)
      expect(res.json().error).toBe(
        "Smart search is turned off on the Immich server. Ask your admin to enable it in Immich's machine learning settings."
      )
      expect(res.body).not.toContain('not enabled')
      // No unscoped retry.
      expect(state.smartBodies).toHaveLength(1)
      fetchMock?.mockRestore()
      __clearPhotoSearchCacheForTests()
      __clearImmichServerVersionCacheForTests()
    }
  })

  it('paginates the cached list without duplicates and without re-querying Immich', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    const ours = await linkImmichAlbum(group.id)
    const ids = Array.from({ length: 5 }, () => randomUUID())

    const state = newState()
    state.albums.set(ours.externalAlbumId, ids)
    state.smart.set(
      ours.externalAlbumId,
      ids.map((id) => item(id))
    )
    await configureImmich(state)

    const seen: string[] = []
    let cursor: string | null = null
    let pages = 0
    do {
      const query: string = `q=Beach&take=2${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`
      const body = (await search(group.id, query, member)).json() as SearchBody
      seen.push(...body.items.map((i) => i.assetId!))
      cursor = body.nextCursor
      pages++
    } while (cursor && pages < 10)

    expect(pages).toBe(3)
    expect(seen).toEqual(ids)
    // One smart-search call for the whole walk (same normalized query).
    expect(state.smartBodies).toHaveLength(1)

    // A malformed cursor restarts from the top.
    const restarted = (await search(group.id, 'q=beach&take=2&cursor=garbage', member)).json() as SearchBody
    expect(restarted.items.map((i) => i.assetId)).toEqual(ids.slice(0, 2))
  })

  it('maps a failure of every searchable album to an error status', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    const ours = await linkImmichAlbum(group.id)

    const state = newState()
    state.failSmartFor = new Set([ours.externalAlbumId])
    await configureImmich(state)

    const res = await search(group.id, 'q=beach', member)
    expect(res.statusCode).toBe(502)
    expect(res.json().error).toBe('Could not reach the Immich server with these settings')
    expect(res.body).not.toContain('boom')
  })

  it('400s when Immich is not configured', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    await linkImmichAlbum(group.id)
    const res = await search(group.id, 'q=beach', member)
    expect(res.statusCode).toBe(400)
  })

  it('is fail-soft when one of several albums fails, and caches that partial result briefly', async () => {
    const member = await createUser()
    const group = await createGroupWithMember(member)
    const good = await linkImmichAlbum(group.id)
    const bad = await linkImmichAlbum(group.id)
    const [a1, a2] = [randomUUID(), randomUUID()]

    const state = newState(V2)
    state.albums.set(good.externalAlbumId, [a1, a2])
    state.smart.set(good.externalAlbumId, [item(a1), item(a2)])
    state.failSmartFor = new Set([bad.externalAlbumId])
    await configureImmich(state)

    const first = (await search(group.id, 'q=beach&take=1', member)).json() as SearchBody
    expect(first.items.map((i) => i.assetId)).toEqual([a1])
    const calls = state.smartBodies.length
    expect(calls).toBe(2)

    // The next page comes from the cache: no re-query, no skipped item.
    const second = (
      await search(group.id, `q=beach&take=1&cursor=${encodeURIComponent(first.nextCursor!)}`, member)
    ).json() as SearchBody
    expect(second.items.map((i) => i.assetId)).toEqual([a2])
    expect(state.smartBodies).toHaveLength(calls)

    // ...but only for about a minute, so the failing album rejoins.
    const now = Date.now()
    vi.spyOn(Date, 'now').mockReturnValue(now + 61_000)
    await search(group.id, 'q=beach&take=1', member)
    expect(state.smartBodies.length).toBeGreaterThan(calls)
  })

  describe('?personId=', () => {
    it('404s when the person is mapped nowhere', async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      const res = await search(group.id, 'q=beach&personId=never-mapped', member)
      expect(res.statusCode).toBe(404)
    })

    it('treats a transient person-filter failure as a failure, not "nobody here"', async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      let searches = 0
      __registerMediaProviderForTests(
        makeFakeProvider(FAKE, {
          async smartSearch() {
            searches++
            return { assets: [summary('asset-a')], next: null }
          },
          async getAlbumAssetPeople() {
            throw new MediaProviderError(FAKE, 'unreachable')
          },
        })
      )
      await prisma.mediaAlbumLink.create({
        data: { groupId: group.id, provider: FAKE, externalAlbumId: 'album', albumName: 'Album' },
      })
      await prisma.mediaPersonLink.create({ data: { provider: FAKE, externalPersonId: 'person-flaky', label: 'B' } })

      const res = await search(group.id, 'q=beach&personId=person-flaky', member)
      expect(res.statusCode).toBe(502)
      expect(searches).toBe(0)
    })

    it('intersects the results with the person filter', async () => {
      const member = await createUser()
      const group = await createGroupWithMember(member)
      __registerMediaProviderForTests(
        makeFakeProvider(FAKE, {
          async smartSearch() {
            return { assets: [summary('asset-a'), summary('asset-b')], next: null }
          },
          async getAlbumAssetPeople() {
            return new Map([['asset-b', [{ id: 'person-b', name: 'B' }]]])
          },
        })
      )
      const link = await prisma.mediaAlbumLink.create({
        data: { groupId: group.id, provider: FAKE, externalAlbumId: 'album', albumName: 'Album' },
      })
      await prisma.mediaPersonLink.create({ data: { provider: FAKE, externalPersonId: 'person-b', label: 'B' } })

      const body = (await search(group.id, 'q=beach&personId=person-b', member)).json() as SearchBody
      expect(body.items.map((i) => i.id)).toEqual([`album:${link.id}:asset-b`])
    })
  })

  it('attaches the embedding post only when the viewer can see it (Circles)', async () => {
    const author = await createUser()
    const outsider = await createUser()
    const group = await createGroupWithMember(author)
    await addMember(group.id, outsider.id)

    __registerMediaProviderForTests(
      makeFakeProvider(FAKE, {
        async smartSearch() {
          return { assets: [summary('asset-public'), summary('asset-circle')], next: null }
        },
      })
    )
    const link = await prisma.mediaAlbumLink.create({
      data: { groupId: group.id, provider: FAKE, externalAlbumId: 'album', albumName: 'Album' },
    })
    const circle = await prisma.circle.create({
      data: { groupId: group.id, name: 'Inner', members: { create: [{ userId: author.id }] } },
    })
    const publicUrl = `/api/media/assets/${link.id}/asset-public/preview.jpg`
    const circleUrl = `/api/media/assets/${link.id}/asset-circle/preview.jpg`
    const publicPost = await createPost({ groupId: group.id, authorId: author.id, uploadedAssetUrls: [publicUrl] })
    const circlePost = await prisma.post.create({
      data: {
        groupId: group.id,
        authorId: author.id,
        content: 'secret',
        circleId: circle.id,
        uploadedAssetUrls: [circleUrl],
      },
    })

    const forOutsider = (await search(group.id, 'q=beach', outsider)).json() as SearchBody
    expect(forOutsider.items[0]).toMatchObject({ postId: publicPost.id, postAssetUrl: publicUrl })
    expect(forOutsider.items[1].postId).toBeUndefined()
    expect(JSON.stringify(forOutsider)).not.toContain(circlePost.id)

    // Same cached list, viewer-specific enrichment.
    const forAuthor = (await search(group.id, 'q=beach', author)).json() as SearchBody
    expect(forAuthor.items[1]).toMatchObject({ postId: circlePost.id, postAssetUrl: circleUrl })
  })
})
