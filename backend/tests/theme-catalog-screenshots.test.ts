import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import fs from 'fs'
import path from 'path'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { buildExportArchive } from '../src/services/export.js'
import { prisma } from '../src/db.js'
import { uploadsDir } from '../src/config.js'
import { invalidateSettingsCache } from '../src/services/settings.js'
import {
  syncCatalogScreenshots,
  drainScreenshotQueue,
  clearScreenshotFailures,
} from '../src/services/themeCatalogs/screenshots.js'
import { catalogEntrySchema } from '../src/services/themeCatalogs/index.js'
import { themePackageSchema } from '../src/services/themeCatalogs/tokens.js'
import { buildTheme, installGithubMock, sha, type FakeRepo } from './themeCatalogFixtures.js'
import { authHeader, buildTestApp, createUser } from './helpers.js'

// Catalog screenshots (issue #542): GitHub is faked, images are real.

const KEY = 'acme/themes'
const themesPath = path.join(uploadsDir, 'themes')

const png = (width = 1600, height = 900, color = '#c0e') =>
  sharp({ create: { width, height, channels: 3, background: color } })
    .png()
    .toBuffer()

describe('theme catalog screenshots', () => {
  let app: FastifyInstance
  let admin: Awaited<ReturnType<typeof createUser>>
  let member: Awaited<ReturnType<typeof createUser>>

  const shotEntry = (name: string, bytes: Buffer, alt = 'Feed') => ({
    asset: name,
    sha256: sha(bytes),
    alt: { en: alt },
  })
  const repoWith = (
    shots: Record<string, Buffer>,
    entryShots: { asset: string; sha256: string; alt: object; device?: string }[],
    version = '1.0.0'
  ): FakeRepo => ({
    tag: `v${version}`,
    themes: [buildTheme('sunset', version, { entry: { screenshots: entryShots } })],
    override: new Map(Object.entries(shots)),
  })
  const getCatalog = async (id: string) => {
    const res = await app.inject({ method: 'GET', url: '/api/admin/theme-catalogs', headers: authHeader(admin) })
    return (
      res.json() as {
        items: { id: string; themes: { screenshots: { n: number; alt: Record<string, string> }[] }[] }[]
      }
    ).items.find((c) => c.id === id)!
  }
  const refresh = async (id: string) => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/admin/theme-catalogs/${id}/refresh`,
      headers: authHeader(admin),
    })
    await drainScreenshotQueue()
    return res
  }
  const add = async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/theme-catalogs',
      headers: authHeader(admin),
      payload: { owner: 'acme', repo: 'themes' },
    })
    expect(res.statusCode, res.body).toBe(201)
    await drainScreenshotQueue()
    return (await getCatalog(res.json().id)) as {
      id: string
      themes: { screenshots: { n: number; alt: Record<string, string> }[] }[]
    }
  }
  const dir = (id: string, version = '1.0.0') => path.join(themesPath, '_catalogs', id, 'sunset', version)

  beforeAll(async () => {
    app = await buildTestApp()
    admin = await createUser({ email: 'shot-admin@example.com', isAdmin: true })
    member = await createUser({ email: 'shot-member@example.com' })
  })
  afterEach(async () => {
    vi.unstubAllGlobals()
    await prisma.installedTheme.deleteMany()
    await prisma.themeCatalog.deleteMany()
    invalidateSettingsCache()
    await drainScreenshotQueue()
    clearScreenshotFailures()
    fs.rmSync(themesPath, { recursive: true, force: true })
  })
  afterAll(async () => {
    await app.close()
  })

  it('re-encodes to a downscaled webp and serves it to admins only', async () => {
    const a = await png(1600, 900)
    installGithubMock({ [KEY]: repoWith({ 'sunset-1.0.0-feed.png': a }, [shotEntry('sunset-1.0.0-feed.png', a)]) })
    const catalog = await add()
    expect(catalog.themes[0].screenshots).toEqual([{ n: 0, alt: { en: 'Feed' } }])
    const url = `/api/admin/theme-catalogs/${catalog.id}/themes/sunset/screenshots/0`
    const res = await app.inject({ method: 'GET', url, headers: authHeader(admin) })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toBe('image/webp')
    expect(res.headers['x-content-type-options']).toBe('nosniff')
    expect(res.headers['cache-control']).toBe('private, max-age=300')
    const meta = await sharp(res.rawPayload).metadata()
    expect(meta.format).toBe('webp')
    expect(meta.width).toBe(1200)

    const pat = (
      await app.inject({
        method: 'POST',
        url: '/api/api-tokens',
        headers: authHeader(admin),
        payload: { name: 's', adminAccess: true },
      })
    ).json().token
    for (const headers of [{ authorization: `Bearer ${pat}` }, authHeader(member)]) {
      expect((await app.inject({ method: 'GET', url, headers })).statusCode).toBe(403)
    }
    expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
    for (const bad of [
      `/api/admin/theme-catalogs/${catalog.id}/themes/sunset/screenshots/1`,
      `/api/admin/theme-catalogs/${catalog.id}/themes/sunset/screenshots/9`,
      `/api/admin/theme-catalogs/${catalog.id}/themes/sunset/screenshots/..`,
      `/api/admin/theme-catalogs/${catalog.id}/themes/nope/screenshots/0`,
      `/api/admin/theme-catalogs/${catalog.id}/themes/_catalogs/screenshots/0`,
      `/api/admin/theme-catalogs/missing/themes/sunset/screenshots/0`,
    ]) {
      expect((await app.inject({ method: 'GET', url: bad, headers: authHeader(admin) })).statusCode, bad).toBe(404)
    }
    // Never reachable through the public upload or theme routes.
    for (const pub of ['/uploads/themes/_catalogs/x/sunset/1.0.0/0.webp', '/themes/_catalogs/1.0.0/theme.css']) {
      const r = await app.inject({ method: 'GET', url: pub, headers: authHeader(admin) })
      expect(r.statusCode, pub).toBe(404)
    }
  })

  it('omits screenshots that fail (checksum, size, undecodable) without failing the catalog', async () => {
    const good = await png()
    const wrongSha = await png(800, 600, '#0c0')
    const big = Buffer.concat([await png(), Buffer.alloc(600 * 1024)])
    const junk = Buffer.from('not an image at all')
    installGithubMock({
      [KEY]: repoWith({ 'a.png': good, 'b.png': wrongSha, 'c.png': big }, [
        shotEntry('a.png', good),
        { asset: 'b.png', sha256: sha('other'), alt: { en: 'B' } },
        shotEntry('c.png', big),
      ]),
    })
    const catalog = await add()
    expect(catalog.themes[0].screenshots.map((s) => s.n)).toEqual([0])

    installGithubMock({ [KEY]: repoWith({ 'a.png': junk }, [shotEntry('a.png', junk)]) })
    const res = await refresh(catalog.id)
    expect(res.statusCode).toBe(200)
    expect(res.json().lastError).toBeNull()
    expect((await getCatalog(catalog.id)).themes[0].screenshots).toEqual([])
    expect(fs.readdirSync(dir(catalog.id))).toEqual([])
  })

  it('keeps unchanged screenshots without downloading, prunes old versions, deletes with the catalog', async () => {
    const a = await png()
    const entry = [shotEntry('a.png', a)]
    const mock = installGithubMock({ [KEY]: repoWith({ 'a.png': a }, entry) })
    const catalog = await add()
    const downloads = () => mock.calls.filter((c) => c.url.includes('/releases/assets/')).length
    const before = downloads()
    await refresh(catalog.id)
    // catalog.json only: the screenshot (same sha256) was kept.
    expect(downloads() - before).toBe(1)

    const b = await png(900, 700, '#00f')
    installGithubMock({ [KEY]: repoWith({ 'b.png': b }, [shotEntry('b.png', b, 'New')], '1.1.0') })
    await refresh(catalog.id)
    expect(fs.existsSync(dir(catalog.id, '1.0.0'))).toBe(false)
    expect(fs.existsSync(path.join(dir(catalog.id, '1.1.0'), '0.webp'))).toBe(true)

    await app.inject({ method: 'DELETE', url: `/api/admin/theme-catalogs/${catalog.id}`, headers: authHeader(admin) })
    expect(fs.existsSync(path.join(themesPath, '_catalogs', catalog.id))).toBe(false)
  })

  it('does not block on downloads, bails for a deleted catalog and sweeps orphan dirs', async () => {
    const a = await png()
    installGithubMock({ [KEY]: repoWith({ 'a.png': a }, [shotEntry('a.png', a)]) })
    // A sync for a catalog row that no longer exists must not recreate its folder.
    await syncCatalogScreenshots(
      'no-such-catalog',
      [{ id: 'sunset', version: '1.0.0', screenshots: [shotEntry('a.png', a)] }],
      [],
      {
        owner: 'acme',
        repo: 'themes',
        token: null,
      }
    )
    expect(fs.existsSync(path.join(themesPath, '_catalogs', 'no-such-catalog'))).toBe(false)

    const orphan = path.join(themesPath, '_catalogs', 'gone-catalog', 'sunset', '1.0.0')
    fs.mkdirSync(orphan, { recursive: true })
    fs.writeFileSync(path.join(orphan, '0.webp'), 'x')
    const live = await add()
    const { runThemeCatalogCheck } = await import('../src/services/themeCatalogs/index.js')
    await runThemeCatalogCheck()
    await drainScreenshotQueue()
    expect(fs.existsSync(path.join(themesPath, '_catalogs', 'gone-catalog'))).toBe(false)
    expect(fs.existsSync(dir(live.id))).toBe(true)
  })

  it('does not re-download a failed screenshot on every refresh', async () => {
    const good = await png()
    const mock = installGithubMock({
      [KEY]: repoWith({ 'a.png': good }, [{ asset: 'a.png', sha256: sha('other'), alt: { en: 'A' } }]),
    })
    const catalog = await add()
    const downloads = () => mock.calls.filter((c) => c.url.includes('/releases/assets/')).length
    const before = downloads()
    await refresh(catalog.id)
    expect(downloads() - before).toBe(1) // catalog.json only
  })

  it('drops invalid screenshots (alt up to 200 chars allowed) without failing the catalog', async () => {
    const a = await png()
    installGithubMock({
      [KEY]: repoWith({ 'a.png': a }, [shotEntry('a.png', a, 'x'.repeat(200))]),
    })
    expect((await add()).themes[0].screenshots).toHaveLength(1)
    await prisma.themeCatalog.deleteMany()
    installGithubMock({
      [KEY]: repoWith({ 'a.png': a }, [shotEntry('a.png', a, 'x'.repeat(201))]),
    })
    const catalog = await add()
    expect(catalog.themes).toHaveLength(1)
    expect(catalog.themes[0].screenshots).toEqual([])
  })

  it('is not part of the export archive', async () => {
    const a = await png()
    installGithubMock({ [KEY]: repoWith({ 'a.png': a }, [shotEntry('a.png', a)]) })
    const { id } = await add()
    expect(fs.existsSync(dir(id))).toBe(true)
    // A font-less installed theme dir proves other theme files still travel.
    fs.mkdirSync(path.join(themesPath, 'sunset', '1.0.0'), { recursive: true })
    fs.writeFileSync(path.join(themesPath, 'sunset', '1.0.0', 'f.woff2'), 'x')
    const archive = await buildExportArchive(true, () => {})
    const chunks: Buffer[] = []
    await new Promise<void>((resolve, reject) => {
      archive.on('data', (c: Buffer) => chunks.push(c))
      archive.on('end', () => resolve())
      archive.on('error', reject)
      void archive.finalize()
    })
    const names = await new Promise<string[]>((resolve, reject) => {
      yauzl.fromBuffer(Buffer.concat(chunks), { lazyEntries: true }, (err, file) => {
        if (err || !file) return reject(err)
        const out: string[] = []
        file.on('entry', (e: yauzl.Entry) => {
          out.push(e.fileName)
          file.readEntry()
        })
        file.on('end', () => resolve(out))
        file.readEntry()
      })
    })
    expect(names.some((n) => n.startsWith('uploads/themes/sunset/'))).toBe(true)
    expect(names.some((n) => n.includes('_catalogs'))).toBe(false)
  })

  describe("members' theme store", () => {
    const install = async (catalogId: string) => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/admin/installed-themes',
        headers: authHeader(admin),
        payload: { catalogId, themeId: 'sunset' },
      })
      expect(res.statusCode, res.body).toBeLessThan(300)
    }
    const offer = (offered: string[]) =>
      app.inject({
        method: 'PUT',
        url: '/api/admin/themes',
        headers: authHeader(admin),
        payload: { offered, default: 'famlin' },
      })
    const storeShots = async () => {
      const res = await app.inject({ method: 'GET', url: '/api/themes', headers: authHeader(member) })
      expect(res.statusCode).toBe(200)
      return (res.json().offered as { id: string; screenshots?: unknown }[]).find((t) => t.id === 'sunset')?.screenshots
    }
    afterEach(async () => {
      await prisma.setting.deleteMany({ where: { key: { in: ['themesOffered', 'themeDefault'] } } })
      invalidateSettingsCache()
    })

    it("lists and serves an offered theme's screenshots, with device, to members", async () => {
      const desk = await png(1600, 900)
      const phone = await png(780, 1688, '#0a0')
      installGithubMock({
        [KEY]: repoWith({ 'd.png': desk, 'm.png': phone }, [
          { ...shotEntry('d.png', desk, 'Desk'), device: 'desktop' },
          { ...shotEntry('m.png', phone, 'Phone'), device: 'mobile' },
        ]),
      })
      const catalog = await add()
      expect(catalog.themes[0].screenshots).toEqual([
        { n: 0, alt: { en: 'Desk' }, device: 'desktop' },
        { n: 1, alt: { en: 'Phone' }, device: 'mobile' },
      ])
      await install(catalog.id)
      const url = '/api/themes/sunset/screenshots/1'
      // Installed but not offered: not in the store, not served.
      expect(await storeShots()).toBeUndefined()
      expect((await app.inject({ method: 'GET', url, headers: authHeader(member) })).statusCode).toBe(404)

      expect((await offer(['famlin', 'sunset'])).statusCode).toBe(200)
      invalidateSettingsCache()
      expect(await storeShots()).toEqual([
        { n: 0, alt: { en: 'Desk' }, device: 'desktop' },
        { n: 1, alt: { en: 'Phone' }, device: 'mobile' },
      ])
      const res = await app.inject({ method: 'GET', url, headers: authHeader(member) })
      expect(res.statusCode).toBe(200)
      expect(res.headers['content-type']).toBe('image/webp')
      expect(res.headers['x-content-type-options']).toBe('nosniff')
      expect((await sharp(res.rawPayload).metadata()).height).toBeGreaterThan(1000)

      // A media token works too (an <Image> uri can't send headers); nothing else does.
      const token = (
        await app.inject({ method: 'GET', url: '/api/uploads/media-token', headers: authHeader(member) })
      ).json().token
      expect((await app.inject({ method: 'GET', url: `${url}?v=1&token=${token}` })).statusCode).toBe(200)
      expect((await app.inject({ method: 'GET', url })).statusCode).toBe(401)
      expect((await app.inject({ method: 'GET', url: `${url}?token=nope` })).statusCode).toBe(401)
      for (const bad of [
        '/api/themes/sunset/screenshots/2',
        '/api/themes/sunset/screenshots/9',
        '/api/themes/sunset/screenshots/..',
        '/api/themes/famlin/screenshots/0',
        '/api/themes/nope/screenshots/0',
        '/api/themes/_catalogs/screenshots/0',
      ]) {
        expect((await app.inject({ method: 'GET', url: bad, headers: authHeader(member) })).statusCode, bad).toBe(404)
      }
    })

    it('keeps showing the installed version while an update is pending, none once the catalog is gone', async () => {
      const a = await png()
      installGithubMock({ [KEY]: repoWith({ 'a.png': a }, [shotEntry('a.png', a, 'Old')]) })
      const catalog = await add()
      await install(catalog.id)
      await offer(['famlin', 'sunset'])
      invalidateSettingsCache()

      const b = await png(900, 700, '#00f')
      installGithubMock({ [KEY]: repoWith({ 'b.png': b }, [shotEntry('b.png', b, 'New')], '1.1.0') })
      await refresh(catalog.id)
      // Both kept: the latest for the admin, the installed one for members.
      expect(fs.existsSync(path.join(dir(catalog.id, '1.0.0'), '0.webp'))).toBe(true)
      expect(fs.existsSync(path.join(dir(catalog.id, '1.1.0'), '0.webp'))).toBe(true)
      expect(await storeShots()).toEqual([{ n: 0, alt: { en: 'Old' } }])
      const served = await app.inject({
        method: 'GET',
        url: '/api/themes/sunset/screenshots/0',
        headers: authHeader(member),
      })
      expect((await sharp(served.rawPayload).metadata()).width).toBe(1200)

      await app.inject({ method: 'DELETE', url: `/api/admin/theme-catalogs/${catalog.id}`, headers: authHeader(admin) })
      await drainScreenshotQueue()
      expect(await storeShots()).toBeUndefined()
    })
  })

  describe('catalog schema', () => {
    const base = buildTheme('sunset', '1.0.0').entry
    it('accepts screenshots and strips unknown keys', () => {
      const parsed = catalogEntrySchema.parse({
        ...base,
        future: 1,
        screenshots: [{ asset: 'a.png', sha256: 'a'.repeat(64), alt: { en: 'x' }, extra: true }],
      })
      expect(parsed).not.toHaveProperty('future')
      expect(parsed.screenshots?.[0]).toEqual({ asset: 'a.png', sha256: 'a'.repeat(64), alt: { en: 'x' } })
    })
    it('keeps a known device and drops an unknown one, never the screenshot', () => {
      const s = { asset: 'a.png', sha256: 'a'.repeat(64), alt: { en: 'x' } }
      const parsed = catalogEntrySchema.parse({
        ...base,
        screenshots: [
          { ...s, device: 'mobile' },
          { ...s, device: 'watch' },
        ],
      })
      expect(parsed.screenshots?.[0].device).toBe('mobile')
      expect(parsed.screenshots?.[1]).toMatchObject(s)
      expect(parsed.screenshots?.[1].device).toBeUndefined()
    })
    it('drops (never rejects) invalid screenshots', () => {
      const s = { asset: 'a.png', sha256: 'a'.repeat(64), alt: { en: 'x' } }
      for (const screenshots of [
        [s, s, s, s],
        [{ ...s, alt: { nl: 'x' } }],
        [{ ...s, alt: { en: 'x'.repeat(201) } }],
      ]) {
        const parsed = catalogEntrySchema.safeParse({ ...base, screenshots })
        expect(parsed.success).toBe(true)
        expect(parsed.data?.screenshots).toBeUndefined()
      }
      expect(
        catalogEntrySchema.parse({ ...base, screenshots: [{ ...s, alt: { en: 'x'.repeat(200) } }] }).screenshots
      ).toHaveLength(1)
    })
    it('keeps the theme package schema strict', () => {
      const pkg = JSON.parse(
        fs.readFileSync(path.join(__dirname, '../../packages/design-tokens/tests/fixtures/themes/social.json'), 'utf8')
      )
      expect(themePackageSchema.safeParse(pkg).success).toBe(true)
      expect(themePackageSchema.safeParse({ ...pkg, unknownKey: 1 }).success).toBe(false)
    })
  })

  it('tolerates unknown top-level and entry keys in a catalog.json', async () => {
    const repo = repoWith({}, [])
    const entry = { ...repo.themes[0].entry, brandNew: { x: 1 } }
    repo.override = new Map([
      ['catalog.json', Buffer.from(JSON.stringify({ schemaVersion: 1, extra: true, themes: [entry] }))],
    ])
    installGithubMock({ [KEY]: repo })
    const catalog = await add()
    expect(catalog.themes).toHaveLength(1)
  })
})
