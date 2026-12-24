// Shared by the personal-immich share and lifecycle suites (issue #660).
import { randomInt } from 'crypto'
import { expect, vi } from 'vitest'
import sharp from 'sharp'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { updateSettings, __resetSettingsCacheForTests } from '../src/services/settings.js'
import { __clearImmichServerVersionCacheForTests } from '../src/services/media/immich.js'
import { __resetLiveAssetCacheForTests } from '../src/services/personalImmich/live.js'
import { addMember, authHeader, createGroup, createUser } from './helpers.js'
import { FakeImmich, FAKE_IMMICH_URL, type FakeAsset } from './personalImmichFake.js'

export const SERVER_KEY = 'server-read-key'

export type TestUser = Awaited<ReturnType<typeof createUser>>

// A real JPEG carrying a GPS position, as Immich's preview might.
export async function gpsJpeg(): Promise<Buffer> {
  return sharp({ create: { width: 2400, height: 1600, channels: 3, background: '#2a7' } })
    .jpeg()
    .withExif({ IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '51/1 0/1 0/1' } })
    .toBuffer()
}

// The rate limits are per IP; every request gets its own.
const ip = () => `10.${randomInt(255)}.${randomInt(255)}.${randomInt(1, 255)}`

export function personalImmichTest(getApp: () => FastifyInstance) {
  const state = { immich: new FakeImmich(), preview: Buffer.alloc(0) }

  async function reset() {
    state.immich = new FakeImmich()
    state.preview = await gpsJpeg()
    vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => state.immich.handle(String(input), init))
    __resetSettingsCacheForTests()
    __clearImmichServerVersionCacheForTests()
    __resetLiveAssetCacheForTests()
    await prisma.userImmichConnection.deleteMany()
    await updateSettings({
      immichServerUrl: FAKE_IMMICH_URL,
      immichApiKey: SERVER_KEY,
      immichPersonalEnabled: true,
    })
  }

  const request = (
    user: TestUser | null,
    method: 'GET' | 'HEAD' | 'PUT' | 'POST' | 'PATCH' | 'DELETE',
    url: string,
    payload?: object,
    headers: Record<string, string> = {}
  ) =>
    getApp().inject({
      method,
      url,
      payload,
      remoteAddress: ip(),
      headers: { ...(user ? authHeader(user) : {}), ...headers },
    })

  async function connected(name = 'Mia') {
    const user = await createUser({ name })
    const account = state.immich.addUser(name)
    const res = await request(user, 'PUT', '/api/personal-immich/connection', { apiKey: account.apiKey })
    expect(res.statusCode).toBe(200)
    return { user, ...account }
  }

  const photo = (ownerId: string, extra: Partial<FakeAsset> = {}) =>
    state.immich.addAsset(ownerId, { preview: state.preview, ...extra })
  const video = (ownerId: string, extra: Partial<FakeAsset> = {}) =>
    photo(ownerId, { type: 'VIDEO', playback: Buffer.from('0123456789'), ...extra })

  const shareRequest = (user: TestUser, assetIds: string[]) =>
    request(user, 'POST', '/api/personal-immich/share', { assetIds })

  async function share(user: TestUser, ...assets: FakeAsset[]) {
    const res = await shareRequest(
      user,
      assets.map((a) => a.id)
    )
    expect(res.statusCode, res.body).toBe(200)
    return res.json().items as { assetId: string; type: string; url: string; thumbnailUrl: string }[]
  }

  async function shareOne(user: TestUser, asset: FakeAsset) {
    const [item] = await share(user, asset)
    return { ...item, key: item.url.slice('/uploads/'.length, -4) }
  }

  const original = (key: string) => `/api/uploads/${key}/original`

  async function family(...users: TestUser[]) {
    const group = await createGroup()
    for (const user of users) await addMember(group.id, user.id)
    return group
  }

  async function post(user: TestUser, body: object) {
    const res = await request(user, 'POST', '/api/posts', body)
    expect(res.statusCode, res.body).toBeLessThan(300)
    return res.json()
  }

  return { state, reset, request, connected, photo, video, share, shareOne, shareRequest, original, family, post }
}
