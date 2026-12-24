// A stateful fake Immich with several users, each with their own API keys
// (issue #660). Install it as global fetch:
//
//   const immich = new FakeImmich()
//   vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => immich.handle(String(input), init))
import { createHash, randomUUID } from 'crypto'

export const FAKE_IMMICH_URL = 'http://immich.test'

export const PERSONAL_PERMISSIONS = ['user.read', 'asset.read', 'asset.view', 'asset.download', 'album.read']

export interface FakeAsset {
  id: string
  ownerId: string
  type: 'IMAGE' | 'VIDEO'
  visibility: 'timeline' | 'archive' | 'hidden' | 'locked'
  isTrashed: boolean
  isFavorite: boolean
  duration: string | number | null
  originalFileName: string
  originalMimeType: string
  takenAt: string
  width: number
  height: number
  thumbnail: Buffer
  preview: Buffer
  original: Buffer
  playback: Buffer
}

export interface FakeAlbum {
  id: string
  ownerId: string
  name: string
  assetIds: string[]
  sharedWith: Set<string>
}

interface FakeKey {
  id: string
  name: string
  userId: string
  permissions: string[]
}

export interface FakeRequestLog {
  apiKey: string | null
  method: string
  // Path and query, without the /api prefix.
  path: string
  url: string
}

interface SearchBody {
  page?: number
  cursor?: string
  size?: number
  albumIds?: string[]
  filter?: { albumIds?: { any?: string[] } }
  visibility?: string
  isFavorite?: boolean
  withDeleted?: boolean
}

export class FakeImmich {
  users = new Map<string, { id: string; name: string; email: string }>()
  keys = new Map<string, FakeKey>()
  assets = new Map<string, FakeAsset>()
  albums = new Map<string, FakeAlbum>()
  // [sharer, recipient]: the sharer's timeline shows up in the recipient's search.
  partners: Array<[string, string]> = []
  down = false
  version = { major: 4, minor: 0, patch: 0 }
  // Immich before 3.0 lists an album's assets inside GET /albums/:id.
  albumResponseHasAssets = false
  // An old server that ignores the search's visibility/isFavorite fields.
  ignoreSearchFilters = false
  // Set to answer every request for a path (without /api) with a redirect.
  redirects = new Map<string, string>()
  log: FakeRequestLog[] = []
  // SSO (Immich's own OAuth login) and the sessions it hands out.
  oauth = true
  // Who the identity provider says is signing in: a code is made for them.
  authorizations = new Map<string, { redirectUri: string; state: string; codeChallenge: string }>()
  codes = new Map<string, { userId: string; redirectUri: string; state: string; codeChallenge: string }>()
  sessions = new Map<string, string>()
  authorizeUrl = 'https://idp.test/authorize'
  private clock = Date.parse('2026-01-01T00:00:00Z')

  addUser(name = 'Immich User', permissions: string[] = PERSONAL_PERMISSIONS) {
    const id = randomUUID()
    this.users.set(id, { id, name, email: `${id.slice(0, 8)}@immich.test` })
    return { userId: id, apiKey: this.addKey(id, permissions) }
  }

  addKey(userId: string, permissions: string[] = PERSONAL_PERMISSIONS) {
    const apiKey = `key-${randomUUID()}`
    this.keys.set(apiKey, { id: randomUUID(), name: 'script', userId, permissions })
    return apiKey
  }

  // The member logs in at the identity provider behind `url` (from
  // /oauth/authorize). Returns the query of the redirect back to Famlin.
  approveSso(url: string, userId: string) {
    const state = new URL(url).searchParams.get('state')!
    const pending = this.authorizations.get(state)!
    const code = `code-${randomUUID()}`
    this.codes.set(code, { userId, ...pending })
    return new URLSearchParams({ code, state, iss: 'https://idp.test', session_state: 'abc' }).toString()
  }

  revokeKey(apiKey: string) {
    this.keys.delete(apiKey)
  }

  // Each new asset is one minute newer than the previous one.
  addAsset(ownerId: string, extra: Partial<FakeAsset> = {}): FakeAsset {
    const id = extra.id ?? randomUUID()
    const video = extra.type === 'VIDEO'
    this.clock += 60_000
    const asset: FakeAsset = {
      id,
      ownerId,
      type: 'IMAGE',
      visibility: 'timeline',
      isTrashed: false,
      isFavorite: false,
      duration: video ? 5000 : null,
      originalFileName: video ? 'VID_0001.MOV' : 'IMG_0001.HEIC',
      originalMimeType: video ? 'video/quicktime' : 'image/heic',
      takenAt: new Date(this.clock).toISOString(),
      width: 4000,
      height: 3000,
      thumbnail: Buffer.from(`thumbnail-${id}`),
      preview: Buffer.from(`preview-${id}`),
      original: Buffer.from(`original-${id}`),
      playback: Buffer.from(`playback-${id}`),
      ...extra,
    }
    this.assets.set(id, asset)
    return asset
  }

  addAlbum(ownerId: string, name: string, assetIds: string[] = [], sharedWith: string[] = []): FakeAlbum {
    const album = { id: randomUUID(), ownerId, name, assetIds, sharedWith: new Set(sharedWith) }
    this.albums.set(album.id, album)
    return album
  }

  sharePartner(fromUserId: string, toUserId: string) {
    this.partners.push([fromUserId, toUserId])
  }

  // Every request made with one of `apiKeys`.
  requestsWith(apiKey: string) {
    return this.log.filter((entry) => entry.apiKey === apiKey)
  }

  private canReadAlbum(userId: string, album: FakeAlbum) {
    return album.ownerId === userId || album.sharedWith.has(userId)
  }

  private canReadAsset(userId: string, asset: FakeAsset) {
    if (asset.ownerId === userId) return true
    if (asset.visibility === 'locked') return false
    if (this.partners.some(([from, to]) => from === asset.ownerId && to === userId)) return true
    return [...this.albums.values()].some((a) => a.assetIds.includes(asset.id) && this.canReadAlbum(userId, a))
  }

  private assetDto(a: FakeAsset) {
    return {
      id: a.id,
      ownerId: a.ownerId,
      type: a.type,
      visibility: a.visibility,
      isArchived: a.visibility === 'archive',
      isTrashed: a.isTrashed,
      isFavorite: a.isFavorite,
      duration: a.duration,
      originalFileName: a.originalFileName,
      originalMimeType: a.originalMimeType,
      fileCreatedAt: a.takenAt,
      localDateTime: a.takenAt,
      width: a.width,
      height: a.height,
    }
  }

  private albumDto(album: FakeAlbum) {
    return {
      id: album.id,
      albumName: album.name,
      assetCount: album.assetIds.length,
      albumThumbnailAssetId: album.assetIds[0] ?? null,
      shared: album.sharedWith.size > 0,
      albumUsers: [
        { role: 'owner', user: { id: album.ownerId } },
        ...[...album.sharedWith].map((id) => ({ role: 'viewer', user: { id } })),
      ],
    }
  }

  async handle(url: string, init: RequestInit = {}): Promise<Response> {
    const parsed = new URL(url)
    const method = init.method ?? 'GET'
    const headers = new Headers(init.headers)
    const apiKey = headers.get('x-api-key')
    const path = parsed.pathname.replace(/^\/api/, '')
    this.log.push({ apiKey, method, path: path + parsed.search, url })
    if (this.down) throw new TypeError('fetch failed')

    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } })
    const noAccess = () => json({ message: 'Not found or no asset.read access' }, 400)

    const redirect = this.redirects.get(path)
    if (redirect) return new Response(null, { status: 302, headers: { location: redirect } })

    if (path === '/server/version') return json(this.version)
    if (path === '/server/ping') return json({ res: 'pong' })
    if (path === '/server/features') return json({ oauth: this.oauth })

    if (path === '/oauth/authorize' && method === 'POST') {
      if (!this.oauth) return json({ message: 'OAuth is not enabled' }, 400)
      const body = JSON.parse(String(init.body)) as { redirectUri: string; state: string; codeChallenge: string }
      this.authorizations.set(body.state, body)
      return json({ url: `${this.authorizeUrl}?${new URLSearchParams({ state: body.state })}` }, 201)
    }
    if (path === '/oauth/callback' && method === 'POST') {
      const body = JSON.parse(String(init.body)) as { url: string; state: string; codeVerifier: string }
      const callback = new URL(body.url)
      const code = callback.searchParams.get('code') ?? ''
      const grant = this.codes.get(code)
      // Codes work once, for the redirect URI, state and PKCE pair they were made for.
      this.codes.delete(code)
      const challenge = createHash('sha256').update(body.codeVerifier).digest('base64url')
      if (
        !grant ||
        grant.codeChallenge !== challenge ||
        grant.state !== body.state ||
        callback.searchParams.get('state') !== body.state ||
        `${callback.origin}${callback.pathname}` !== grant.redirectUri
      )
        return json({ message: 'OAuth login failed' }, 400)
      const accessToken = `session-${randomUUID()}`
      this.sessions.set(accessToken, grant.userId)
      return json({ accessToken, userId: grant.userId }, 201)
    }

    const bearer = headers.get('authorization')?.replace(/^Bearer /, '')
    if (bearer) {
      const userId = this.sessions.get(bearer)
      if (!userId) return json({ message: 'Invalid user token' }, 401)
      if (path === '/api-keys' && method === 'POST') {
        const body = JSON.parse(String(init.body)) as { name: string; permissions: string[] }
        const secret = this.addKey(userId, body.permissions)
        const key = this.keys.get(secret)!
        key.name = body.name
        return json({ secret, apiKey: { id: key.id, name: key.name } }, 201)
      }
      const keyMatch = /^\/api-keys\/([^/]+)$/.exec(path)
      if (keyMatch && method === 'DELETE') {
        for (const [secret, key] of this.keys)
          if (key.id === keyMatch[1] && key.userId === userId) this.keys.delete(secret)
        return new Response(null, { status: 204 })
      }
      if (path === '/auth/logout' && method === 'POST') {
        this.sessions.delete(bearer)
        return json({ successful: true })
      }
    }

    const key = apiKey ? this.keys.get(apiKey) : undefined
    if (!key) return json({ message: 'Invalid API key' }, 401)
    const me = key.userId
    const allowed = (permission: string) => key.permissions.includes('all') || key.permissions.includes(permission)
    const forbidden = () => json({ message: 'Missing permission' }, 403)

    if (path === '/api-keys/me') return json({ id: randomUUID(), permissions: key.permissions })
    if (path === '/users/me') return allowed('user.read') ? json(this.users.get(me)) : forbidden()

    if (path === '/search/metadata' && method === 'POST') {
      if (!allowed('asset.read')) return forbidden()
      const body = JSON.parse(String(init.body)) as SearchBody
      if (body.page !== undefined && !Number.isInteger(body.page))
        return json({ message: 'page must be a number' }, 400)
      // Immich >= 3.2: the structured filter pages by cursor and can't be
      // mixed with the deprecated flat fields.
      if (body.filter && (body.page !== undefined || body.albumIds !== undefined))
        return json({ message: 'filter cannot be combined with legacy fields' }, 400)
      const albumIds: string[] | undefined = body.filter?.albumIds?.any ?? body.albumIds
      let assets: FakeAsset[]
      if (albumIds) {
        const albums = albumIds.map((id) => this.albums.get(id))
        if (albums.some((a) => !a || !this.canReadAlbum(me, a))) return noAccess()
        assets = albums.flatMap((a) => a!.assetIds.map((id) => this.assets.get(id)!))
      } else {
        const owners = new Set([me, ...this.partners.filter(([, to]) => to === me).map(([from]) => from)])
        assets = [...this.assets.values()].filter((a) => owners.has(a.ownerId))
      }
      assets = assets.filter((a) => {
        if (a.isTrashed && !body.withDeleted) return false
        if (this.ignoreSearchFilters) return true
        if (body.visibility && a.visibility !== body.visibility) return false
        if (body.isFavorite !== undefined && a.isFavorite !== body.isFavorite) return false
        return true
      })
      assets.sort((a, b) => b.takenAt.localeCompare(a.takenAt))
      const size = body.size ?? 250
      const page = body.filter ? Number(body.cursor ?? 1) : (body.page ?? 1)
      const items = assets.slice((page - 1) * size, page * size).map((a) => this.assetDto(a))
      const nextPage = page * size < assets.length ? String(page + 1) : null
      return json({
        assets: {
          items,
          count: items.length,
          nextPage: body.filter ? null : nextPage,
          nextCursor: body.filter ? nextPage : null,
        },
      })
    }

    if (path === '/albums' && method === 'GET') {
      if (!allowed('album.read')) return forbidden()
      const all = [...this.albums.values()].filter((a) => this.canReadAlbum(me, a))
      // Older servers: `shared=true` lists shared albums, no filter only owned ones.
      const list =
        this.version.major >= 4
          ? all
          : parsed.searchParams.get('shared') === 'true'
            ? all.filter((a) => a.sharedWith.size > 0)
            : all.filter((a) => a.ownerId === me)
      return json(list.map((a) => this.albumDto(a)))
    }

    let m = /^\/albums\/([^/]+)$/.exec(path)
    if (m) {
      if (!allowed('album.read')) return forbidden()
      const album = this.albums.get(m[1])
      if (!album || !this.canReadAlbum(me, album)) return noAccess()
      const assets = this.albumResponseHasAssets
        ? { assets: album.assetIds.map((id) => this.assetDto(this.assets.get(id)!)) }
        : {}
      return json({ ...this.albumDto(album), ...assets })
    }

    m = /^\/assets\/([^/]+?)(\/original|\/thumbnail|\/video\/playback)?$/.exec(path)
    if (m && method === 'GET') {
      const [, id, kind] = m
      const permission = !kind ? 'asset.read' : kind === '/original' ? 'asset.download' : 'asset.view'
      if (!allowed(permission)) return forbidden()
      const asset = this.assets.get(id)
      if (!asset || !this.canReadAsset(me, asset)) return noAccess()
      if (!kind) return json(this.assetDto(asset))
      if (kind === '/thumbnail') {
        const bytes = parsed.searchParams.get('size') === 'preview' ? asset.preview : asset.thumbnail
        return this.bytes(bytes, 'image/jpeg', headers.get('range'))
      }
      if (kind === '/original') return this.bytes(asset.original, asset.originalMimeType, headers.get('range'))
      return this.bytes(asset.playback, 'video/mp4', headers.get('range'))
    }

    return json({ message: `unexpected ${method} ${path}` }, 500)
  }

  private bytes(data: Buffer, contentType: string, range: string | null) {
    const headers: Record<string, string> = { 'content-type': contentType, 'accept-ranges': 'bytes' }
    const match = range ? /^bytes=(\d+)-(\d*)$/.exec(range) : null
    let body = data
    let status = 200
    if (match) {
      const start = Number(match[1])
      const end = match[2] ? Math.min(Number(match[2]), data.length - 1) : data.length - 1
      body = data.subarray(start, end + 1)
      headers['content-range'] = `bytes ${start}-${end}/${data.length}`
      status = 206
    }
    headers['content-length'] = String(body.length)
    return new Response(new Uint8Array(body), { status, headers })
  }
}
