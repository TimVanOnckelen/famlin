import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import fs from 'fs'
import path from 'path'
import { prisma } from '../src/db.js'
import { uploadsDir } from '../src/config.js'
import { getAllSettings, invalidateSettingsCache } from '../src/services/settings.js'
import { runThemeCatalogCheck } from '../src/services/themeCatalogs/index.js'
import { renderInstalledThemeCss, themePackageSchema } from '../src/services/themeCatalogs/tokens.js'
import { buildTheme, FONT_BYTES, installGithubMock, sha, type FakeRepo } from './themeCatalogFixtures.js'
import { authHeader, buildTestApp, createUser } from './helpers.js'

// Theme catalogs (issue #542): GitHub is faked (fetch stubbed), the rest is
// the real app and database.

const TOKEN = 'ghp_secrettoken1234567890'
const KEY = 'acme/themes'
const themesPath = path.join(uploadsDir, 'themes')

describe('theme catalogs', () => {
  let app: FastifyInstance
  let admin: Awaited<ReturnType<typeof createUser>>
  let member: Awaited<ReturnType<typeof createUser>>
  let gh: ReturnType<typeof installGithubMock>
  // Everything the server answered, to prove the token never appears in it.
  let bodies: string[] = []

  const publicRepo = (themes = [buildTheme('sunset', '1.0.0', { fonts: true })], tag = 'v1.0.0'): FakeRepo => ({
    tag,
    themes,
  })

  async function call(
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    payload?: object,
    user = admin
  ) {
    const res = await app.inject({ method, url, headers: authHeader(user), payload })
    bodies.push(res.body)
    return res
  }
  const addCatalog = async (body: object = { owner: 'acme', repo: 'themes' }) => {
    const res = await call('POST', '/api/admin/theme-catalogs', body)
    expect(res.statusCode, res.body).toBe(201)
    return res.json() as { id: string }
  }
  const install = (catalogId: string, themeId = 'sunset') =>
    call('POST', '/api/admin/installed-themes', { catalogId, themeId })

  beforeAll(async () => {
    app = await buildTestApp()
    admin = await createUser({ email: 'catalog-admin@example.com', isAdmin: true })
    member = await createUser({ email: 'catalog-member@example.com' })
  })

  afterEach(async () => {
    vi.unstubAllGlobals()
    bodies = []
    await prisma.installedTheme.deleteMany()
    await prisma.themeCatalog.deleteMany()
    await prisma.setting.deleteMany({ where: { key: { in: ['themesOffered', 'themeDefault'] } } })
    await prisma.user.update({ where: { id: member.id }, data: { uiTheme: null } })
    invalidateSettingsCache()
    fs.rmSync(themesPath, { recursive: true, force: true })
  })

  afterAll(async () => {
    await app.close()
  })

  describe('catalogs', () => {
    it('adds a private catalog with a token that never leaves the server', async () => {
      gh = installGithubMock({ [KEY]: { ...publicRepo(), token: TOKEN } })
      const res = await call('POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: 'themes', token: TOKEN })
      expect(res.statusCode).toBe(201)
      const body = res.json()
      expect(body).toMatchObject({
        owner: 'acme',
        repo: 'themes',
        tokenSet: true,
        lastError: null,
        latestRelease: 'v1.0.0',
        themes: [{ id: 'sunset', version: '1.0.0', installedVersion: null, style: 'social', hasDark: false }],
      })
      expect(body).not.toHaveProperty('token')

      const list = await call('GET', '/api/admin/theme-catalogs')
      expect(list.json().items).toHaveLength(1)
      expect(list.json().items[0].tokenSet).toBe(true)

      // Stored, but in no response; sent to api.github.com only.
      expect((await prisma.themeCatalog.findFirstOrThrow()).token).toBe(TOKEN)
      for (const text of bodies) expect(text).not.toContain(TOKEN)
      for (const c of gh.calls) {
        expect(c.authorization === undefined || new URL(c.url).hostname === 'api.github.com').toBe(true)
      }
    })

    it('carries a theme author through the catalog, installation and every theme list', async () => {
      gh = installGithubMock({
        [KEY]: publicRepo([
          buildTheme('sunset', '1.0.0', { entry: { author: { name: 'Jane Doe', github: 'janedoe' } } }),
          buildTheme('dawn', '1.0.0', { entry: { author: { name: 'x'.repeat(61), github: 'janedoe' } } }),
          buildTheme('dusk', '1.0.0', { entry: { author: { name: 'Plain', github: 'not a login!' } } }),
          buildTheme('noon', '1.0.0'),
        ]),
      })
      const { id } = await addCatalog()
      const themes = (await call('GET', '/api/admin/theme-catalogs')).json().items[0].themes
      const byId = Object.fromEntries(themes.map((t: { id: string }) => [t.id, t]))
      expect(byId.sunset.author).toEqual({ name: 'Jane Doe', github: 'janedoe' })
      // An invalid author drops just the author, never the theme or the catalog.
      expect(byId.dawn).toBeDefined()
      expect(byId.dawn.author).toBeUndefined()
      expect(byId.dusk.author).toBeUndefined()
      expect(byId.noon.author).toBeUndefined()

      expect((await install(id, 'sunset')).statusCode).toBe(201)
      const admin_ = (await call('GET', '/api/admin/themes')).json()
      expect(admin_.available.find((t: { id: string }) => t.id === 'sunset').author).toEqual({
        name: 'Jane Doe',
        github: 'janedoe',
      })
      expect(admin_.available.find((t: { id: string }) => t.id === 'famlin').author).toEqual({ name: 'Famlin' })
      await call('PUT', '/api/admin/themes', { offered: ['famlin', 'sunset'], default: 'famlin' })
      const store = (await call('GET', '/api/themes', undefined, member)).json()
      expect(store.offered.find((t: { id: string }) => t.id === 'sunset').author).toEqual({
        name: 'Jane Doe',
        github: 'janedoe',
      })
    })

    it('reports a coded error for an unknown repo, a bad token and a duplicate', async () => {
      gh = installGithubMock({ [KEY]: { ...publicRepo(), token: TOKEN } })
      const unknown = await call('POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: 'missing' })
      expect(unknown.statusCode).toBe(400)
      expect(unknown.json().code).toBe('catalogNotFound')
      const noToken = await call('POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: 'themes' })
      expect(noToken.json().code).toBe('catalogNotFound')
      expect(await prisma.themeCatalog.count()).toBe(0)

      const badChars = await call('POST', '/api/admin/theme-catalogs', {
        owner: 'acme',
        repo: 'themes',
        token: 'abc\r\nX-Evil: 1',
      })
      expect(badChars.statusCode).toBe(400)
      const badRepo = await call('POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: '../x' })
      expect(badRepo.statusCode).toBe(400)

      await addCatalog({ owner: 'acme', repo: 'themes', token: TOKEN })
      const dup = await call('POST', '/api/admin/theme-catalogs', { owner: 'ACME', repo: 'Themes', token: TOKEN })
      expect(dup.statusCode).toBe(409)
      expect(dup.json().code).toBe('catalogExists')
    })

    it('rejects a release that is not a valid catalog', async () => {
      gh = installGithubMock({
        [KEY]: { ...publicRepo(), override: new Map([['catalog.json', Buffer.from('{"schemaVersion":2}')]]) },
      })
      const res = await call('POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: 'themes' })
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('catalogInvalid')
    })

    it('PATCH keeps, replaces and removes the token, and drops it when the repo changes', async () => {
      gh = installGithubMock({ [KEY]: publicRepo(), 'acme/other': publicRepo() })
      const { id } = await addCatalog({ owner: 'acme', repo: 'themes', token: TOKEN })
      const tokenOf = async () => (await prisma.themeCatalog.findUniqueOrThrow({ where: { id } })).token

      expect((await call('PATCH', `/api/admin/theme-catalogs/${id}`, {})).statusCode).toBe(200)
      expect(await tokenOf()).toBe(TOKEN)
      await call('PATCH', `/api/admin/theme-catalogs/${id}`, { token: '' })
      expect(await tokenOf()).toBe(TOKEN)

      const replaced = await call('PATCH', `/api/admin/theme-catalogs/${id}`, { token: 'ghp_replacedtoken123456' })
      expect(replaced.json().tokenSet).toBe(true)
      expect(await tokenOf()).toBe('ghp_replacedtoken123456')

      // Pointing the catalog at another repo without a token drops the saved one.
      const moved = await call('PATCH', `/api/admin/theme-catalogs/${id}`, { repo: 'other' })
      expect(moved.statusCode).toBe(200)
      expect(moved.json()).toMatchObject({ repo: 'other', tokenSet: false })
      expect(await tokenOf()).toBeNull()
      // ... and with a new token it is set.
      await call('PATCH', `/api/admin/theme-catalogs/${id}`, { repo: 'themes', token: 'ghp_anothertoken123456' })
      expect(await tokenOf()).toBe('ghp_anothertoken123456')

      const removed = await call('PATCH', `/api/admin/theme-catalogs/${id}`, { token: null })
      expect(removed.json().tokenSet).toBe(false)
      expect(await tokenOf()).toBeNull()

      // A saved token is not sent anywhere but api.github.com, ever.
      for (const c of gh.calls) {
        if (new URL(c.url).hostname !== 'api.github.com') expect(c.authorization).toBeUndefined()
      }
      for (const text of bodies) {
        expect(text).not.toContain(TOKEN)
        expect(text).not.toContain('ghp_replacedtoken123456')
        expect(text).not.toContain('ghp_anothertoken123456')
      }
    })

    it('a failing PATCH changes nothing', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog({ owner: 'acme', repo: 'themes', token: TOKEN })
      const res = await call('PATCH', `/api/admin/theme-catalogs/${id}`, { repo: 'gone' })
      expect(res.statusCode).toBe(400)
      const row = await prisma.themeCatalog.findUniqueOrThrow({ where: { id } })
      expect(row).toMatchObject({ repo: 'themes', token: TOKEN })
    })

    it('deleting a catalog keeps its installed themes', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      expect((await install(id)).statusCode).toBe(201)
      expect((await call('DELETE', `/api/admin/theme-catalogs/${id}`)).statusCode).toBe(204)
      const row = await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })
      expect(row.catalogId).toBeNull()
      expect((await app.inject({ method: 'GET', url: '/themes/sunset/1.0.0/theme.css' })).statusCode).toBe(200)
      expect((await call('DELETE', `/api/admin/theme-catalogs/${id}`)).statusCode).toBe(404)
    })

    it('refresh records an error code, not a message', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      delete gh.repos[KEY]
      const res = await call('POST', `/api/admin/theme-catalogs/${id}/refresh`)
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('catalogNotFound')
      const row = await prisma.themeCatalog.findUniqueOrThrow({ where: { id } })
      expect(row.lastError).toBe('catalogNotFound')
      expect(row.lastCheckedAt).not.toBeNull()
      // Cached themes stay visible while the catalog is unreachable.
      expect((await call('GET', '/api/admin/theme-catalogs')).json().items[0].themes).toHaveLength(1)
    })
  })

  describe('installing', () => {
    it('installs a theme with its fonts, but does not offer it', async () => {
      gh = installGithubMock({ [KEY]: { ...publicRepo(), token: TOKEN } })
      const { id } = await addCatalog({ owner: 'acme', repo: 'themes', token: TOKEN })
      const res = await install(id)
      expect(res.statusCode, res.body).toBe(201)
      expect(res.json().theme).toMatchObject({ id: 'sunset', source: 'catalog', version: 1, packageVersion: '1.0.0' })
      expect(res.json().catalog.themes[0].installedVersion).toBe('1.0.0')

      const row = await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })
      expect(row).toMatchObject({ catalogId: id, version: '1.0.0', availableVersion: null })
      expect(themePackageSchema.safeParse(row.package).success).toBe(true)
      expect(fs.readFileSync(path.join(themesPath, 'sunset', '1.0.0', 'sunset-Regular.woff2'))).toEqual(FONT_BYTES)

      // The token authorized API calls only: the redirect hops carried none.
      const downloads = gh.calls.filter((c) => new URL(c.url).hostname.endsWith('githubusercontent.com'))
      expect(downloads.length).toBeGreaterThanOrEqual(3)
      for (const c of downloads) expect(c.authorization).toBeUndefined()
      for (const text of bodies) expect(text).not.toContain(TOKEN)

      // Listed for the admin with its source, not offered to members yet.
      const available = (await call('GET', '/api/admin/themes')).json()
      expect(available.available.find((t: { id: string }) => t.id === 'sunset')).toMatchObject({
        source: 'catalog',
        version: 1,
        packageVersion: '1.0.0',
        style: 'social',
        availableVersion: null,
        minClient: { web: 4, mobile: 4 },
      })
      expect(available.offered).not.toContain('sunset')
      const info = (await app.inject({ method: 'GET', url: '/api/auth/server-info' })).json()
      expect(info.features).toContain('themeCatalogs')
      expect(info.themes.offered.map((t: { id: string }) => t.id)).not.toContain('sunset')
    })

    it('offers it once the admin ticks it, with its stylesheet and (to members) its tokens', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      const put = await call('PUT', '/api/admin/themes', { offered: ['famlin', 'sunset'], default: 'famlin' })
      expect(put.statusCode).toBe(200)
      expect(put.json().offered).toEqual(['famlin', 'sunset'])

      const info = (await app.inject({ method: 'GET', url: '/api/auth/server-info' })).json()
      expect(info.themes.offered).toEqual([
        {
          id: 'famlin',
          style: 'flat',
          minClient: { web: 1, mobile: 1 },
          hasDark: false,
          author: { name: 'Famlin' },
          layout: { webNav: 'sidebar', mobileTabBar: 'bottom', webShortcutsColumn: false, webComposerCard: false },
        },
        {
          id: 'sunset',
          style: 'social',
          minClient: { web: 4, mobile: 4 },
          hasDark: false,
          source: 'catalog',
          version: 1,
          packageVersion: '1.0.0',
          cssUrl: '/themes/sunset/1.0.0/theme.css',
          layout: { webNav: 'topbar', mobileTabBar: 'top', webShortcutsColumn: true, webComposerCard: true },
        },
      ])

      const store = (await call('GET', '/api/themes', undefined, member)).json()
      const sunset = store.offered.find((t: { id: string }) => t.id === 'sunset')
      expect(sunset).toMatchObject({
        source: 'catalog',
        version: 1,
        packageVersion: '1.0.0',
        cssUrl: '/themes/sunset/1.0.0/theme.css',
        name: { en: 'Theme sunset', nl: 'Thema sunset' },
        tags: ['modern'],
        tokens: { id: 'sunset', style: 'social', dark: null },
      })
      expect(sunset.tokens.colors.primary).toMatch(/^#/)
      expect(sunset.tokens.radii.card).toBeTypeOf('number')
      expect(sunset.tokens.elevation.card).toHaveProperty('opacity')
      expect(store.offered.find((t: { id: string }) => t.id === 'famlin')).not.toHaveProperty('tokens')

      // A member can pick it now.
      const pick = await call('PATCH', '/api/auth/me', { uiTheme: 'sunset' }, member)
      expect(pick.statusCode).toBe(200)
    })

    it('rejects a theme whose checksum does not match, leaving nothing behind', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      gh.repos[KEY].override = new Map([['sunset-1.0.0.json', Buffer.from('{"tampered":true}')]])
      const res = await install(id)
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('themeChecksum')
      expect(await prisma.installedTheme.count()).toBe(0)
      expect(fs.existsSync(path.join(themesPath, 'sunset'))).toBe(false)
    })

    it('rejects a font whose checksum does not match, or that is not woff2', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      gh.repos[KEY].override = new Map([['sunset-Regular.woff2', Buffer.from('wOF2-but-other-bytes')]])
      expect((await install(id)).json().code).toBe('themeChecksum')

      // Matching checksum, wrong magic bytes.
      const notWoff = Buffer.from('this is not a font')
      const bad = buildTheme('sunset', '1.0.0', { fonts: true })
      bad.assets.set('sunset-Regular.woff2', notWoff)
      ;(bad.entry.fonts as { sha256: string }[])[0].sha256 = sha(notWoff)
      gh.repos[KEY] = publicRepo([bad])
      const res = await install(id)
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('themeInvalid')
      expect(fs.existsSync(path.join(themesPath, 'sunset'))).toBe(false)
    })

    it('rejects a theme that fails the contrast rules', async () => {
      gh = installGithubMock({
        [KEY]: publicRepo([buildTheme('sunset', '1.0.0', { mutate: (p) => (p.light.color.textMuted = '#dddddd') })]),
      })
      const { id } = await addCatalog()
      const res = await install(id)
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('themeContrast')
      expect(await prisma.installedTheme.count()).toBe(0)
    })

    it('rejects packages that are not plain tokens, or do not match their catalog entry', async () => {
      gh = installGithubMock({
        [KEY]: publicRepo([
          buildTheme('sunset', '1.0.0', { mutate: (p) => (p.css = 'body { display: none }') }),
          buildTheme('dusk', '1.0.0', { mutate: (p) => (p.id = 'other') }),
          buildTheme('dawn', '1.0.0', { entry: { hasDark: true } }),
        ]),
      })
      const { id } = await addCatalog()
      for (const themeId of ['sunset', 'dusk', 'dawn']) {
        const res = await install(id, themeId)
        expect(res.statusCode, themeId).toBe(400)
        expect(res.json().code).toBe('themeInvalid')
      }
      expect(await prisma.installedTheme.count()).toBe(0)
    })

    it('rejects oversized assets, by metadata and by what is actually sent', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      gh.repos[KEY].declaredSize = { 'sunset-1.0.0.json': 65 * 1024 }
      expect((await install(id)).json().code).toBe('themeTooLarge')
      gh.repos[KEY].declaredSize = { 'sunset-Regular.woff2': 513 * 1024 }
      expect((await install(id)).json().code).toBe('themeTooLarge')

      // The release lies about the size: the stream is cut off at the limit.
      gh.repos[KEY].declaredSize = { 'sunset-Regular.woff2': 100 }
      gh.repos[KEY].override = new Map([['sunset-Regular.woff2', Buffer.alloc(600 * 1024, 1)]])
      expect((await install(id)).json().code).toBe('themeTooLarge')
      expect(await prisma.installedTheme.count()).toBe(0)
    })

    it('refuses a redirect to a host that is not GitHub', async () => {
      gh = installGithubMock({ [KEY]: { ...publicRepo(), token: TOKEN } })
      const { id } = await addCatalog({ owner: 'acme', repo: 'themes', token: TOKEN })
      gh.repos[KEY].redirectTo = 'https://evil.example/theme.json'
      const res = await install(id)
      expect(res.statusCode).toBe(400)
      expect(gh.calls.map((c) => new URL(c.url).hostname)).not.toContain('evil.example')
      expect(await prisma.installedTheme.count()).toBe(0)
    })

    it("never lets a catalog take a built-in id, or another catalog's theme", async () => {
      gh = installGithubMock({
        [KEY]: publicRepo([buildTheme('famlin', '1.0.0'), buildTheme('sunset', '1.0.0')]),
        'acme/rival': publicRepo([buildTheme('sunset', '9.0.0')]),
      })
      const { id } = await addCatalog()
      const builtin = await install(id, 'famlin')
      expect(builtin.statusCode).toBe(409)
      expect(builtin.json().code).toBe('themeIdTaken')

      expect((await install(id)).statusCode).toBe(201)
      const rival = await addCatalog({ owner: 'acme', repo: 'rival' })
      const taken = await install(rival.id)
      expect(taken.statusCode).toBe(409)
      expect(taken.json().code).toBe('themeIdTaken')
      expect((await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })).version).toBe('1.0.0')
    })

    it('does not let Install replace or downgrade an installed theme', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      expect((await install(id)).statusCode).toBe(201)
      gh.repos[KEY] = publicRepo([buildTheme('sunset', '0.5.0')], 'v0.5.0')
      const downgrade = await install(id)
      expect(downgrade.statusCode).toBe(409)
      expect(downgrade.json().code).toBe('themeIdTaken')
      gh.repos[KEY] = publicRepo([buildTheme('sunset', '2.0.0')], 'v2.0.0')
      const replace = await install(id)
      expect(replace.statusCode).toBe(409)
      expect(replace.json().code).toBe('themeIdTaken')
      expect((await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })).version).toBe('1.0.0')
      // Update is the way to a newer version.
      expect((await call('POST', '/api/admin/installed-themes/sunset/update')).statusCode).toBe(200)
    })

    it('maps a lost race on the catalog unique index to catalogExists', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      await addCatalog()
      // Let the pre-check pass as if a concurrent request had not committed yet.
      const spy = vi.spyOn(prisma.themeCatalog, 'findFirst').mockResolvedValueOnce(null)
      const res = await call('POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: 'themes' })
      spy.mockRestore()
      expect(res.statusCode).toBe(409)
      expect(res.json().code).toBe('catalogExists')
    })

    it('leaves an installed theme whose package no longer validates out of every list', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      await call('PUT', '/api/admin/themes', { offered: ['famlin', 'sunset'], default: 'famlin' })
      const ids = async (url: string, user?: typeof member) => {
        const res = await app.inject({ method: 'GET', url, headers: user ? authHeader(user) : undefined })
        return (res.json().themes?.offered ?? res.json().offered).map((t: { id: string }) => t.id)
      }
      expect(await ids('/api/auth/server-info')).toContain('sunset')
      expect(await ids('/api/themes', member)).toContain('sunset')

      await prisma.installedTheme.update({ where: { id: 'sunset' }, data: { package: { id: 'sunset' } } })
      expect(await ids('/api/auth/server-info')).not.toContain('sunset')
      expect(await ids('/api/themes', member)).not.toContain('sunset')
    })

    it('says so for a theme that is not in the catalog', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      const res = await install(id, 'nothere')
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('themeNotInCatalog')
      expect((await install('missing-catalog')).statusCode).toBe(404)
    })
  })

  describe('serving', () => {
    it('serves the generated stylesheet and fonts publicly with immutable caching', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)

      const css = await app.inject({ method: 'GET', url: '/themes/sunset/1.0.0/theme.css' })
      expect(css.statusCode).toBe(200)
      expect(css.headers['content-type']).toBe('text/css; charset=utf-8')
      expect(css.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(css.headers['x-content-type-options']).toBe('nosniff')
      const row = await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })
      const expected = renderInstalledThemeCss(themePackageSchema.parse(row.package), '1.0.0')
      expect(css.body).toBe(expected)
      expect(css.body).toContain(":root[data-theme='sunset'],")
      expect(css.body).toContain("src: url('/themes/sunset/1.0.0/fonts/sunset-Regular.woff2') format('woff2');")

      const font = await app.inject({ method: 'GET', url: '/themes/sunset/1.0.0/fonts/sunset-Regular.woff2' })
      expect(font.statusCode).toBe(200)
      expect(font.headers['content-type']).toBe('font/woff2')
      expect(font.headers['x-content-type-options']).toBe('nosniff')
      expect(font.headers['cache-control']).toBe('public, max-age=31536000, immutable')
      expect(font.rawPayload).toEqual(FONT_BYTES)
    })

    it('redirects another version of an installed theme to the current one, without immutable caching', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)

      const css = await app.inject({ method: 'GET', url: '/themes/sunset/0.9.0/theme.css' })
      expect(css.statusCode).toBe(302)
      expect(css.headers.location).toBe('/themes/sunset/1.0.0/theme.css')
      expect(css.headers['cache-control']).toBe('no-cache')

      const font = await app.inject({ method: 'GET', url: '/themes/sunset/0.9.0/fonts/sunset-Regular.woff2' })
      expect(font.statusCode).toBe(302)
      expect(font.headers.location).toBe('/themes/sunset/1.0.0/fonts/sunset-Regular.woff2')
      expect(font.headers['cache-control']).toBe('no-cache')
      // A font the current version doesn't declare, or an unknown theme: 404.
      expect((await app.inject({ method: 'GET', url: '/themes/sunset/0.9.0/fonts/old.woff2' })).statusCode).toBe(404)
      expect((await app.inject({ method: 'GET', url: '/themes/nope/0.9.0/theme.css' })).statusCode).toBe(404)
      // The current version keeps its immutable caching.
      const current = await app.inject({ method: 'GET', url: '/themes/sunset/1.0.0/theme.css' })
      expect(current.headers['cache-control']).toBe('public, max-age=31536000, immutable')
    })

    it('404s anything else, and never serves the font directory through /uploads', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      for (const url of [
        '/themes/nope/1.0.0/theme.css',
        '/themes/..%2F..%2Fetc/1.0.0/theme.css',
        '/themes/sunset/1.0.0/fonts/other.woff2',
        '/themes/sunset/1.0.0/fonts/sunset-Regular.txt',
        '/themes/sunset/1.0.0/fonts/..%2Ftheme.css',
      ]) {
        expect((await app.inject({ method: 'GET', url })).statusCode, url).toBe(404)
      }
      const viaUploads = await app.inject({
        method: 'GET',
        url: '/uploads/themes/sunset/1.0.0/sunset-Regular.woff2',
        headers: authHeader(member),
      })
      expect(viaUploads.statusCode).toBe(404)
    })
  })

  describe('updating and the daily check', () => {
    it('flags a newer version on refresh and installs it on request only', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      await call('PUT', '/api/admin/themes', { offered: ['famlin', 'sunset'], default: 'sunset' })

      gh.repos[KEY] = publicRepo([buildTheme('sunset', '1.1.0', { fonts: true })], 'v1.1.0')
      const refreshed = await call('POST', `/api/admin/theme-catalogs/${id}/refresh`)
      expect(refreshed.statusCode).toBe(200)
      expect(refreshed.json().themes[0]).toMatchObject({
        version: '1.1.0',
        installedVersion: '1.0.0',
        availableVersion: '1.1.0',
      })
      // Nothing was installed by itself.
      expect((await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })).version).toBe('1.0.0')

      const updated = await call('POST', '/api/admin/installed-themes/sunset/update')
      expect(updated.statusCode, updated.body).toBe(200)
      expect(updated.json().theme).toMatchObject({
        id: 'sunset',
        version: 2,
        packageVersion: '1.1.0',
        availableVersion: null,
      })
      const row = await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })
      expect(row).toMatchObject({ version: '1.1.0', revision: 2, availableVersion: null })
      expect(fs.existsSync(path.join(themesPath, 'sunset', '1.1.0', 'sunset-Regular.woff2'))).toBe(true)
      expect(fs.existsSync(path.join(themesPath, 'sunset', '1.0.0'))).toBe(false)
      expect((await app.inject({ method: 'GET', url: '/themes/sunset/1.1.0/theme.css' })).statusCode).toBe(200)
      // The old URL (cached by a client) redirects to the current one, uncached.
      const stale = await app.inject({ method: 'GET', url: '/themes/sunset/1.0.0/theme.css' })
      expect(stale.statusCode).toBe(302)
      expect(stale.headers.location).toBe('/themes/sunset/1.1.0/theme.css')
      expect(stale.headers['cache-control']).toBe('no-cache')
      // Still offered, still the default: an update never changes the choice.
      expect((await call('GET', '/api/admin/themes')).json()).toMatchObject({
        offered: ['famlin', 'sunset'],
        default: 'sunset',
      })

      const again = await call('POST', '/api/admin/installed-themes/sunset/update')
      expect(again.statusCode).toBe(409)
      expect(again.json().code).toBe('themeNoUpdate')
      expect((await call('POST', '/api/admin/installed-themes/unknown/update')).statusCode).toBe(404)
    })

    it('a failed update leaves the installed version untouched', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      gh.repos[KEY] = publicRepo(
        [buildTheme('sunset', '1.1.0', { fonts: true, mutate: (p) => (p.light.color.textBody = '#eeeeee') })],
        'v1.1.0'
      )
      const res = await call('POST', '/api/admin/installed-themes/sunset/update')
      expect(res.statusCode).toBe(400)
      expect(res.json().code).toBe('themeContrast')
      expect((await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })).version).toBe('1.0.0')
      expect(fs.existsSync(path.join(themesPath, 'sunset', '1.0.0', 'sunset-Regular.woff2'))).toBe(true)
      expect(fs.existsSync(path.join(themesPath, 'sunset', '1.1.0'))).toBe(false)
    })

    it('the daily check sets availableVersion, records errors, and installs nothing', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      expect(await runThemeCatalogCheck()).toEqual({ checked: 1, failed: 0, updates: 0 })

      gh.repos[KEY] = publicRepo([buildTheme('sunset', '1.2.0')], 'v1.2.0')
      expect(await runThemeCatalogCheck()).toEqual({ checked: 1, failed: 0, updates: 1 })
      let theme = await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })
      expect(theme).toMatchObject({ version: '1.0.0', availableVersion: '1.2.0' })
      let catalog = await prisma.themeCatalog.findUniqueOrThrow({ where: { id } })
      expect(catalog).toMatchObject({ latestRelease: 'v1.2.0', lastError: null })
      expect(catalog.lastCheckedAt).not.toBeNull()
      expect(fs.existsSync(path.join(themesPath, 'sunset', '1.2.0'))).toBe(false)

      // The repo disappears: the error code is recorded, the notice stays.
      delete gh.repos[KEY]
      expect(await runThemeCatalogCheck()).toEqual({ checked: 1, failed: 1, updates: 1 })
      catalog = await prisma.themeCatalog.findUniqueOrThrow({ where: { id } })
      expect(catalog.lastError).toBe('catalogNotFound')
      theme = await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })
      expect(theme.availableVersion).toBe('1.2.0')

      // The catalog drops back to the installed version: the notice clears.
      gh.repos[KEY] = publicRepo()
      await runThemeCatalogCheck()
      expect((await prisma.installedTheme.findUniqueOrThrow({ where: { id: 'sunset' } })).availableVersion).toBeNull()
    })
  })

  describe('removing', () => {
    it('removes the theme, its fonts and its place in the offered list and default', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      await install(id)
      await call('PUT', '/api/admin/themes', { offered: ['famlin', 'sunset'], default: 'sunset' })
      await call('PATCH', '/api/auth/me', { uiTheme: 'sunset' }, member)

      const res = await call('DELETE', '/api/admin/installed-themes/sunset')
      expect(res.statusCode).toBe(204)
      expect(await prisma.installedTheme.count()).toBe(0)
      expect(fs.existsSync(path.join(themesPath, 'sunset'))).toBe(false)
      const settings = await getAllSettings()
      expect(settings.themesOffered).toEqual(['famlin'])
      expect(settings.themeDefault).toBe('famlin')
      const admin_ = (await call('GET', '/api/admin/themes')).json()
      expect(admin_.default).toBe('famlin')
      expect(admin_.available.map((t: { id: string }) => t.id)).not.toContain('sunset')
      // Members who picked it keep the row; clients fall back on their own.
      expect((await prisma.user.findUniqueOrThrow({ where: { id: member.id } })).uiTheme).toBe('sunset')
      expect((await app.inject({ method: 'GET', url: '/themes/sunset/1.0.0/theme.css' })).statusCode).toBe(404)
      expect((await call('DELETE', '/api/admin/installed-themes/sunset')).statusCode).toBe(404)
      // The catalog still lists it as installable.
      expect((await call('GET', '/api/admin/theme-catalogs')).json().items[0].themes[0].installedVersion).toBeNull()
    })
  })

  describe('authorization', () => {
    it('is for signed-in admins only: an API token, even with admin access, gets 403', async () => {
      gh = installGithubMock({ [KEY]: publicRepo() })
      const { id } = await addCatalog()
      const created = await app.inject({
        method: 'POST',
        url: '/api/api-tokens',
        headers: authHeader(admin),
        payload: { name: 'script', adminAccess: true },
      })
      const pat = { authorization: `Bearer ${created.json().token}` }
      const routes: [string, string, object?][] = [
        ['GET', '/api/admin/theme-catalogs'],
        ['POST', '/api/admin/theme-catalogs', { owner: 'acme', repo: 'x' }],
        ['PATCH', `/api/admin/theme-catalogs/${id}`, { token: null }],
        ['DELETE', `/api/admin/theme-catalogs/${id}`],
        ['POST', `/api/admin/theme-catalogs/${id}/refresh`],
        ['POST', '/api/admin/installed-themes', { catalogId: id, themeId: 'sunset' }],
        ['POST', '/api/admin/installed-themes/sunset/update'],
        ['DELETE', '/api/admin/installed-themes/sunset'],
      ]
      for (const headers of [pat, authHeader(member)]) {
        for (const [method, url, payload] of routes) {
          const res = await app.inject({ method: method as 'GET', url, headers, payload })
          expect(res.statusCode, `${method} ${url}`).toBe(403)
        }
      }
      expect(await prisma.themeCatalog.count()).toBe(1)
      const anonymous = await app.inject({ method: 'GET', url: '/api/admin/theme-catalogs' })
      expect(anonymous.statusCode).toBe(401)
    })
  })
})
