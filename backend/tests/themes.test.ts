import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import { buildTestApp, createUser, authHeader } from './helpers.js'
import { prisma } from '../src/db.js'
import { invalidateSettingsCache } from '../src/services/settings.js'
import {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  STYLE_LAYOUT_DEFAULTS,
  THEME_STYLES,
  injectThemeIntoHtml,
  resolveLayout,
  themeConfigFrom,
  type ThemeDefinition,
} from '../src/services/themes.js'
import { WEB_NAV_VALUES, themeLayoutSchema } from '../src/services/themeCatalogs/tokens.js'
import { SUPPORTED_LANGUAGES } from '../src/i18n/index.js'

// Famlin ships no themes besides `famlin`: Social, Classic 95, Glass and
// Glossy '07 live in the official catalog. These fixtures (the same token files
// the catalog packages carry) stand in for them as installed themes.
const fixturesDir = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '../../packages/design-tokens/tests/fixtures/themes'
)
const fixture = (id: string) => JSON.parse(fs.readFileSync(path.join(fixturesDir, `${id}.json`), 'utf8'))
const CATALOG_STYLES: Record<string, { style: string; hasDark: boolean; level: number }> = {
  social: { style: 'social', hasDark: false, level: 4 },
  classic95: { style: 'bevel', hasDark: false, level: 4 },
  glass: { style: 'glass', hasDark: true, level: 4 },
  glossy07: { style: 'glossy', hasDark: false, level: 4 },
}
const installedDefinition = (id: string): ThemeDefinition => ({
  id,
  version: 1,
  packageVersion: '1.0.0',
  source: 'catalog',
  cssUrl: `/themes/${id}/1.0.0/theme.css`,
  style: CATALOG_STYLES[id].style,
  layout: resolveLayout(CATALOG_STYLES[id].style),
  hasDark: CATALOG_STYLES[id].hasDark,
  tags: [],
  minClient: { web: 4, mobile: 4 },
  name: { en: id },
  description: { en: id },
})
const installFixture = (id: string) =>
  prisma.installedTheme.upsert({
    where: { id },
    create: {
      id,
      version: '1.0.0',
      manifest: {
        id,
        version: '1.0.0',
        name: { en: id },
        description: { en: id },
        tags: [],
        style: CATALOG_STYLES[id].style,
        hasDark: CATALOG_STYLES[id].hasDark,
        author: { name: 'Jane Doe', github: 'janedoe' },
      },
      package: fixture(id),
    },
    update: {},
  })

// A theme that hasn't shipped, for the pure helpers' registry parameter.
const retro: ThemeDefinition = {
  id: 'unshipped',
  version: 1,
  style: 'bevel',
  layout: resolveLayout('bevel'),
  tags: ['retro'],
  minClient: { web: 1, mobile: 2 },
  hasDark: true,
  name: { en: 'Classic 95' },
  description: { en: 'Grey bevels.' },
}
const registry = [...BUILTIN_THEMES, retro]
const html = '<!doctype html>\n<html lang="en">\n  <head><title>Famlin</title></head><body></body>\n</html>'

describe('built-in theme registry', () => {
  it('has famlin, with unique ids, known styles and every language', () => {
    expect(BUILTIN_THEMES.map((t) => t.id)).toEqual([DEFAULT_THEME_ID])
    expect(BUILTIN_THEMES[0].author).toEqual({ name: 'Famlin' })
    expect(new Set(BUILTIN_THEMES.map((t) => t.id)).size).toBe(BUILTIN_THEMES.length)
    for (const theme of BUILTIN_THEMES) {
      expect(THEME_STYLES).toContain(theme.style)
      expect(theme.id).toMatch(/^[a-z0-9][a-z0-9-]*$/)
      for (const language of SUPPORTED_LANGUAGES) {
        expect(theme.name[language], `${theme.id} name ${language}`).toBeTruthy()
        expect(theme.description[language], `${theme.id} description ${language}`).toBeTruthy()
      }
    }
  })
})

describe('themeConfigFrom', () => {
  it('offers every built-in theme and defaults to famlin when never configured', () => {
    expect(themeConfigFrom({ themesOffered: [], themeDefault: '' }, registry)).toEqual({
      offered: ['famlin', 'unshipped'],
      default: 'famlin',
    })
    expect(themeConfigFrom({ themesOffered: [], themeDefault: '' })).toEqual({ offered: ['famlin'], default: 'famlin' })
  })

  it('always offers famlin and drops ids it does not know', () => {
    expect(themeConfigFrom({ themesOffered: ['unshipped', 'gone'], themeDefault: 'unshipped' }, registry)).toEqual({
      offered: ['famlin', 'unshipped'],
      default: 'unshipped',
    })
  })

  it('never offers an installed (catalog) theme until the admin ticks it', () => {
    const installed: ThemeDefinition = {
      ...retro,
      id: 'sunset',
      version: 1,
      packageVersion: '1.0.0',
      source: 'catalog',
      style: 'social',
      minClient: { web: 4, mobile: 4 },
    }
    const withInstalled = [...BUILTIN_THEMES, installedDefinition('social'), installed]
    expect(themeConfigFrom({ themesOffered: [], themeDefault: 'sunset' }, withInstalled)).toEqual({
      offered: ['famlin'],
      default: 'famlin',
    })
    expect(themeConfigFrom({ themesOffered: ['social', 'sunset'], themeDefault: 'sunset' }, withInstalled)).toEqual({
      offered: ['famlin', 'social', 'sunset'],
      default: 'sunset',
    })
  })

  it('replaces a default that is no longer offered with famlin', () => {
    expect(themeConfigFrom({ themesOffered: ['famlin'], themeDefault: 'unshipped' }, registry)).toEqual({
      offered: ['famlin'],
      default: 'famlin',
    })
  })
})

describe('injectThemeIntoHtml', () => {
  it('leaves index.html byte-identical for a famlin default', () => {
    expect(injectThemeIntoHtml(html, { offered: ['famlin'], default: 'famlin' }, registry)).toBe(html)
  })

  it('puts a non-famlin default on <html>', () => {
    const out = injectThemeIntoHtml(html, { offered: ['famlin', 'unshipped'], default: 'unshipped' }, registry)
    expect(out).toContain('<html lang="en" data-theme="unshipped" data-style="bevel" data-theme-dark="">')
  })

  it("links an installed default theme's stylesheet in <head>", () => {
    const installed: ThemeDefinition = {
      ...retro,
      id: 'sunset',
      version: 1,
      packageVersion: '1.0.0',
      source: 'catalog',
      cssUrl: '/themes/sunset/1.0.0/theme.css',
    }
    const out = injectThemeIntoHtml(html, { offered: ['famlin', 'sunset'], default: 'sunset' }, [
      ...BUILTIN_THEMES,
      installed,
    ])
    expect(out).toContain('data-theme="sunset"')
    expect(out).toContain('<link rel="stylesheet" href="/themes/sunset/1.0.0/theme.css" data-theme-css></head>')
  })

  it('injects an installed glass default with its dark variant, and classic95 without one', () => {
    const reg = [...BUILTIN_THEMES, installedDefinition('glass'), installedDefinition('classic95')]
    const glass = injectThemeIntoHtml(html, { offered: ['famlin', 'glass'], default: 'glass' }, reg)
    expect(glass).toContain('<html lang="en" data-theme="glass" data-style="glass" data-theme-dark="">')
    expect(glass).toContain('href="/themes/glass/1.0.0/theme.css" data-theme-css')
    const classic = injectThemeIntoHtml(html, { offered: ['famlin', 'classic95'], default: 'classic95' }, reg)
    expect(classic).toContain('<html lang="en" data-theme="classic95" data-style="bevel">')
  })

  it('is keyed on the style, not the id: any id with style social gets data-style="social"', () => {
    const reg = [...BUILTIN_THEMES, { ...installedDefinition('social'), id: 'my-blue' }]
    const out = injectThemeIntoHtml(html, { offered: ['famlin', 'my-blue'], default: 'my-blue' }, reg)
    expect(out).toContain('data-theme="my-blue" data-style="social"')
  })
})

describe('theme routes', () => {
  let app: FastifyInstance
  let admin: Awaited<ReturnType<typeof createUser>>
  let member: Awaited<ReturnType<typeof createUser>>

  beforeAll(async () => {
    app = await buildTestApp()
    admin = await createUser({ email: 'theme-admin@example.com', isAdmin: true })
    member = await createUser({ email: 'theme-member@example.com' })
  })

  afterAll(async () => {
    await prisma.installedTheme.deleteMany({ where: { id: { in: Object.keys(CATALOG_STYLES) } } })
    await prisma.setting.deleteMany({ where: { key: { in: ['themesOffered', 'themeDefault'] } } })
    invalidateSettingsCache()
    await app.close()
  })

  it('advertises the feature and the default on server-info, without auth', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/server-info' })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(body.features).toContain('uiThemes')
    expect(body.themes).toEqual({
      default: 'famlin',
      offered: [
        {
          id: 'famlin',
          style: 'flat',
          minClient: { web: 1, mobile: 1 },
          hasDark: false,
          author: { name: 'Famlin' },
          layout: { webNav: 'sidebar', mobileTabBar: 'bottom', webShortcutsColumn: false, webComposerCard: false },
        },
      ],
    })
  })

  it('lists the store for members only', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/themes' })).statusCode).toBe(401)
    const res = await app.inject({ method: 'GET', url: '/api/themes', headers: authHeader(member) })
    expect(res.statusCode).toBe(200)
    expect(res.json().default).toBe('famlin')
    expect(res.json().offered[0]).toMatchObject({ id: 'famlin', version: 1, tags: ['modern'] })
    expect(res.json().offered[0].name.en).toBe('Famlin')
    expect(res.json().offered.map((t: { id: string }) => t.id)).toEqual(['famlin'])
  })

  it('offers installed themes only once ticked, with style, level, author and tokens', async () => {
    for (const id of Object.keys(CATALOG_STYLES)) await installFixture(id)
    const hdr = authHeader(admin)
    const before = await app.inject({ method: 'GET', url: '/api/admin/themes', headers: hdr })
    expect(before.json().offered).toEqual(['famlin'])
    expect(before.json().available.map((t: { id: string }) => t.id)).toEqual(['famlin', ...Object.keys(CATALOG_STYLES)])
    const put = await app.inject({
      method: 'PUT',
      url: '/api/admin/themes',
      headers: hdr,
      payload: { offered: ['famlin', ...Object.keys(CATALOG_STYLES)], default: 'glass' },
    })
    expect(put.statusCode).toBe(200)

    const info = (await app.inject({ method: 'GET', url: '/api/auth/server-info' })).json().themes
    expect(info.default).toBe('glass')
    expect(info.offered.find((t: { id: string }) => t.id === 'glass')).toMatchObject({
      style: 'glass',
      hasDark: true,
      minClient: { web: 4, mobile: 4 },
      source: 'catalog',
      cssUrl: '/themes/glass/1.0.0/theme.css',
      author: { name: 'Jane Doe', github: 'janedoe' },
    })
    expect(info.offered.find((t: { id: string }) => t.id === 'famlin').author).toEqual({ name: 'Famlin' })
    expect(info.offered.find((t: { id: string }) => t.id === 'glass').tokens).toBeUndefined()

    const store = (await app.inject({ method: 'GET', url: '/api/themes', headers: authHeader(member) })).json()
    const glossy = store.offered.find((t: { id: string }) => t.id === 'glossy07')
    expect(glossy).toMatchObject({ style: 'glossy', author: { name: 'Jane Doe' } })
    expect(glossy.tokens).toMatchObject({ id: 'glossy07', style: 'glossy' })

    // A member can pick an installed theme.
    const picked = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: authHeader(member),
      payload: { uiTheme: 'social' },
    })
    expect(picked.statusCode).toBe(200)
    await prisma.user.update({ where: { id: member.id }, data: { uiTheme: null } })

    // An invalid author in the manifest is just left out.
    await prisma.installedTheme.update({
      where: { id: 'social' },
      data: {
        manifest: {
          id: 'social',
          style: 'social',
          hasDark: false,
          tags: [],
          name: { en: 'S' },
          description: { en: 'S' },
          author: { name: '' },
        },
      },
    })
    const again = (await app.inject({ method: 'GET', url: '/api/themes', headers: authHeader(member) })).json()
    expect(again.offered.find((t: { id: string }) => t.id === 'social').author).toBeUndefined()

    await app.inject({
      method: 'PUT',
      url: '/api/admin/themes',
      headers: hdr,
      payload: { offered: [], default: 'famlin' },
    })
    await prisma.installedTheme.deleteMany({ where: { id: { in: Object.keys(CATALOG_STYLES) } } })
  })

  it('lets a member pick an offered theme and go back to the default', async () => {
    const me = authHeader(member)
    const before = await app.inject({ method: 'GET', url: '/api/auth/me', headers: me })
    expect(before.json().uiTheme).toBeNull()

    const picked = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: me,
      payload: { uiTheme: 'famlin' },
    })
    expect(picked.statusCode).toBe(200)
    expect(picked.json().uiTheme).toBe('famlin')

    const reset = await app.inject({ method: 'PATCH', url: '/api/auth/me', headers: me, payload: { uiTheme: null } })
    expect(reset.json().uiTheme).toBeNull()
  })

  it('refuses a theme that is not offered', async () => {
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: authHeader(member),
      payload: { uiTheme: 'not-a-theme' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('themeNotOffered')
  })

  it('keeps a stored theme that stopped being offered (clients fall back)', async () => {
    await prisma.user.update({ where: { id: member.id }, data: { uiTheme: 'retired-theme' } })
    const res = await app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(member) })
    expect(res.json().uiTheme).toBe('retired-theme')
    await prisma.user.update({ where: { id: member.id }, data: { uiTheme: null } })
  })

  it('admin: reads and writes the offered themes and default', async () => {
    expect(
      (await app.inject({ method: 'GET', url: '/api/admin/themes', headers: authHeader(member) })).statusCode
    ).toBe(403)
    const read = await app.inject({ method: 'GET', url: '/api/admin/themes', headers: authHeader(admin) })
    expect(read.statusCode).toBe(200)
    expect(read.json()).toMatchObject({ offered: ['famlin'], default: 'famlin' })
    expect(read.json().available.map((t: { id: string }) => t.id)).toEqual(['famlin'])

    // famlin is offered even when the list leaves it out.
    const write = await app.inject({
      method: 'PUT',
      url: '/api/admin/themes',
      headers: authHeader(admin),
      payload: { offered: [], default: 'famlin' },
    })
    expect(write.statusCode).toBe(200)
    expect(write.json()).toMatchObject({ offered: ['famlin'], default: 'famlin' })
    const stored = await prisma.setting.findUnique({ where: { key: 'themesOffered' } })
    expect(stored?.value).toBe('famlin')
  })

  it('admin: rejects unknown ids', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/admin/themes',
      headers: authHeader(admin),
      payload: { offered: ['famlin', 'nope'], default: 'famlin' },
    })
    expect(res.statusCode).toBe(400)
    expect(res.json().code).toBe('unknownTheme')
  })

  it('is not writable through the generic settings PATCH', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: authHeader(admin),
      payload: { themeDefault: 'nope', themesOffered: ['nope'] },
    })
    const stored = await prisma.setting.findUnique({ where: { key: 'themeDefault' } })
    expect(stored?.value).toBe('famlin')
  })
})

describe('theme layouts', () => {
  it('keeps the defaults table in step with the api-client copy', async () => {
    const { STYLE_LAYOUT_DEFAULTS: clientDefaults } = await import('../../packages/api-client/src/themeLayout.js')
    expect(STYLE_LAYOUT_DEFAULTS).toEqual(clientDefaults)
  })

  it('keeps the webNav values in step with the api-client copy', async () => {
    const { WEB_NAV_VALUES: clientValues } = await import('../../packages/api-client/src/themeLayout.js')
    expect([...WEB_NAV_VALUES]).toEqual([...clientValues])
  })

  it('accepts the dock, rail, header and drawer menus in a package, and nothing unknown', () => {
    for (const webNav of ['dock', 'rail', 'header', 'drawer']) {
      expect(themeLayoutSchema.safeParse({ webNav }).success).toBe(true)
    }
    expect(themeLayoutSchema.safeParse({ webNav: 'hamburger' }).success).toBe(false)
  })

  it('resolves defaults per style, overrides and unknown styles', () => {
    expect(resolveLayout('social')).toEqual({
      webNav: 'topbar',
      mobileTabBar: 'top',
      webShortcutsColumn: true,
      webComposerCard: true,
    })
    expect(resolveLayout('glass').mobileTabBar).toBe('floating')
    expect(resolveLayout('mystery')).toEqual(resolveLayout('flat'))
    expect(resolveLayout('flat', { webNav: 'topbar', webComposerCard: true })).toMatchObject({
      webNav: 'topbar',
      mobileTabBar: 'bottom',
      webComposerCard: true,
      webShortcutsColumn: false,
    })
  })

  it('gives the built-in famlin theme the flat layout', () => {
    expect(BUILTIN_THEMES[0].layout).toEqual(resolveLayout('flat'))
  })

  it('puts data-nav="topbar" on the html only for a top-bar default', () => {
    const topbar: ThemeDefinition = { ...retro, id: 'bar', layout: resolveLayout('flat', { webNav: 'topbar' }) }
    const reg = [...BUILTIN_THEMES, topbar, retro]
    expect(injectThemeIntoHtml(html, { offered: ['famlin', 'bar'], default: 'bar' }, reg)).toContain(
      'data-nav="topbar"'
    )
    expect(injectThemeIntoHtml(html, { offered: ['famlin', 'unshipped'], default: 'unshipped' }, reg)).not.toContain(
      'data-nav'
    )
  })

  it('puts every other non-sidebar menu on the html as data-nav', () => {
    for (const webNav of ['dock', 'rail', 'header', 'drawer'] as const) {
      const theme: ThemeDefinition = { ...retro, id: 'menu', layout: resolveLayout('flat', { webNav }) }
      expect(
        injectThemeIntoHtml(html, { offered: ['famlin', 'menu'], default: 'menu' }, [...BUILTIN_THEMES, theme])
      ).toContain(`data-nav="${webNav}"`)
    }
  })
})
