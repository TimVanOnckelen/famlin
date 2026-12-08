import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildTestApp, createUser, authHeader } from './helpers.js'
import { prisma } from '../src/db.js'
import { invalidateSettingsCache } from '../src/services/settings.js'
import {
  BUILTIN_THEMES,
  DEFAULT_THEME_ID,
  THEME_STYLES,
  injectThemeIntoHtml,
  themeConfigFrom,
  type ThemeDefinition,
} from '../src/services/themes.js'
import { SUPPORTED_LANGUAGES } from '../src/i18n/index.js'

// A theme that hasn't shipped, for the pure helpers' registry parameter.
const retro: ThemeDefinition = {
  id: 'unshipped',
  version: 1,
  style: 'bevel',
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
    expect(BUILTIN_THEMES[0].id).toBe(DEFAULT_THEME_ID)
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
  it('offers every theme and defaults to famlin when never configured', () => {
    expect(themeConfigFrom({ themesOffered: [], themeDefault: '' }, registry)).toEqual({
      offered: ['famlin', 'social', 'classic95', 'glass', 'glossy07', 'unshipped'],
      default: 'famlin',
    })
  })

  it('offers every built-in by default, with famlin first', () => {
    const config = themeConfigFrom({ themesOffered: [], themeDefault: '' })
    expect(config.offered).toEqual(['famlin', 'social', 'classic95', 'glass', 'glossy07'])
    expect(themeConfigFrom({ themesOffered: ['social'], themeDefault: 'social' })).toEqual({
      offered: ['famlin', 'social'],
      default: 'social',
    })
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
    const withInstalled = [...BUILTIN_THEMES, installed]
    expect(themeConfigFrom({ themesOffered: [], themeDefault: 'sunset' }, withInstalled)).toEqual({
      offered: ['famlin', 'social', 'classic95', 'glass', 'glossy07'],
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

  it('injects the glass default with its dark variant, and classic95 without one', () => {
    const glass = injectThemeIntoHtml(html, { offered: ['famlin', 'glass'], default: 'glass' })
    expect(glass).toContain('<html lang="en" data-theme="glass" data-style="glass" data-theme-dark="">')
    const classic = injectThemeIntoHtml(html, { offered: ['famlin', 'classic95'], default: 'classic95' })
    expect(classic).toContain('<html lang="en" data-theme="classic95" data-style="bevel">')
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
        { id: 'famlin', style: 'flat', minClient: { web: 1, mobile: 1 }, hasDark: false },
        { id: 'social', style: 'social', minClient: { web: 1, mobile: 1 }, hasDark: false },
        { id: 'classic95', style: 'bevel', minClient: { web: 2, mobile: 2 }, hasDark: false },
        { id: 'glass', style: 'glass', minClient: { web: 2, mobile: 2 }, hasDark: true },
        { id: 'glossy07', style: 'glossy', minClient: { web: 3, mobile: 3 }, hasDark: false },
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
    expect(res.json().offered.map((t: { id: string }) => t.id)).toEqual([
      'famlin',
      'social',
      'classic95',
      'glass',
      'glossy07',
    ])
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
    expect(read.json()).toMatchObject({
      offered: ['famlin', 'social', 'classic95', 'glass', 'glossy07'],
      default: 'famlin',
    })
    expect(read.json().available.map((t: { id: string }) => t.id)).toEqual([
      'famlin',
      'social',
      'classic95',
      'glass',
      'glossy07',
    ])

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
