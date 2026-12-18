import fs from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { THEME_STORAGE_KEY, WEB_THEME_LEVEL, applyTheme } from '../theme'

const root = document.documentElement
const attrs = () => ({
  theme: root.getAttribute('data-theme'),
  style: root.getAttribute('data-style'),
  scheme: root.getAttribute('data-scheme'),
})

const bootScript = fs.readFileSync(path.resolve(__dirname, '../../../public/theme-boot.js'), 'utf8')
const runBoot = () => new Function(bootScript)()

function mockPrefersDark(dark: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn().mockImplementation((query: string) => ({
      matches: dark && query.includes('dark'),
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }))
  )
}

beforeEach(() => {
  for (const name of ['data-theme', 'data-style', 'data-scheme', 'data-theme-dark', 'data-nav'])
    root.removeAttribute(name)
  document.head.querySelectorAll('link[data-theme-css]').forEach((link) => link.remove())
  localStorage.clear()
  mockPrefersDark(false)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('applyTheme', () => {
  it('leaves <html> without attributes for famlin', () => {
    applyTheme({ id: 'famlin', style: 'flat', hasDark: false, fellBack: false }, { remember: true })
    expect(attrs()).toEqual({ theme: null, style: null, scheme: null })
  })

  it('sets theme and style, and remembers them while signed in', () => {
    applyTheme({ id: 'classic95', style: 'bevel', hasDark: false, fellBack: false }, { remember: true })
    expect(attrs()).toEqual({ theme: 'classic95', style: 'bevel', scheme: null })
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!)).toEqual({
      id: 'classic95',
      style: 'bevel',
      dark: false,
      layout: { webNav: 'sidebar', mobileTabBar: 'bottom', webShortcutsColumn: false, webComposerCard: false },
    })
  })

  it('draws the dark variant only when the theme has one and the device prefers dark', () => {
    mockPrefersDark(true)
    applyTheme({ id: 'social', style: 'flat', hasDark: true, fellBack: false }, { remember: true })
    expect(attrs().scheme).toBe('dark')
    applyTheme({ id: 'classic95', style: 'bevel', hasDark: false, fellBack: false }, { remember: true })
    expect(attrs().scheme).toBeNull()
  })

  it('forgets the remembered theme when signed out', () => {
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'social', style: 'flat', dark: false }))
    applyTheme({ id: 'famlin', style: 'flat', hasDark: false, fellBack: false }, { remember: false })
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
  })
})

describe('applyTheme layout (data-nav)', () => {
  const nav = () => root.getAttribute('data-nav')

  it('puts data-nav=topbar on <html> for the Social style by default, whatever the theme id', () => {
    applyTheme({ id: 'anything', style: 'social', hasDark: false, fellBack: false }, { remember: true })
    expect(nav()).toBe('topbar')
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!).layout.webNav).toBe('topbar')
  })

  it('follows an explicit layout over the style default, both ways', () => {
    applyTheme(
      { id: 'a', style: 'flat', hasDark: false, fellBack: false, layout: { webNav: 'topbar' } },
      { remember: false }
    )
    expect(nav()).toBe('topbar')
    applyTheme(
      { id: 'b', style: 'social', hasDark: false, fellBack: false, layout: { webNav: 'sidebar' } },
      { remember: false }
    )
    expect(nav()).toBeNull()
  })

  it('puts the dock, rail, header and drawer menus on <html> as data-nav', () => {
    for (const webNav of ['dock', 'rail', 'header', 'drawer'] as const) {
      applyTheme({ id: 'a', style: 'flat', hasDark: false, fellBack: false, layout: { webNav } }, { remember: true })
      expect(nav()).toBe(webNav)
      expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!).layout.webNav).toBe(webNav)
    }
  })

  it('removes data-nav again for a sidebar theme', () => {
    applyTheme({ id: 'social', style: 'social', hasDark: false, fellBack: false }, { remember: false })
    applyTheme({ id: 'famlin', style: 'flat', hasDark: false, fellBack: false }, { remember: false })
    expect(nav()).toBeNull()
  })
})

describe('theme-boot.js', () => {
  it('draws the remembered layout, and a style default for an older stored theme', () => {
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ id: 'x', style: 'flat', dark: false, layout: { webNav: 'topbar' } })
    )
    runBoot()
    expect(root.getAttribute('data-nav')).toBe('topbar')
    root.removeAttribute('data-nav')
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'social', style: 'social', dark: false }))
    runBoot()
    expect(root.getAttribute('data-nav')).toBe('topbar')
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'x', style: 'bevel', dark: false }))
    runBoot()
    expect(root.getAttribute('data-nav')).toBeNull()
  })

  it('draws a remembered or server-injected dock, rail, header or drawer', () => {
    for (const webNav of ['dock', 'rail', 'header', 'drawer']) {
      localStorage.setItem(
        THEME_STORAGE_KEY,
        JSON.stringify({ id: 'x', style: 'flat', dark: false, layout: { webNav } })
      )
      runBoot()
      expect(root.getAttribute('data-nav')).toBe(webNav)
      localStorage.clear()
      root.setAttribute('data-nav', webNav)
      runBoot()
      expect(root.getAttribute('data-nav')).toBe(webNav)
      root.removeAttribute('data-nav')
    }
  })

  it('keeps the server-injected data-nav when nothing is remembered', () => {
    root.setAttribute('data-nav', 'topbar')
    runBoot()
    expect(root.getAttribute('data-nav')).toBe('topbar')
  })

  it('changes nothing when there is no theme anywhere', () => {
    runBoot()
    expect(attrs()).toEqual({ theme: null, style: null, scheme: null })
  })

  it('draws the remembered theme over the injected server default', () => {
    root.setAttribute('data-theme', 'social')
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'famlin', style: 'flat', dark: false }))
    runBoot()
    expect(attrs()).toEqual({ theme: null, style: null, scheme: null })
  })

  it('keeps the injected server default when nothing is remembered', () => {
    root.setAttribute('data-theme', 'classic95')
    root.setAttribute('data-style', 'bevel')
    root.setAttribute('data-theme-dark', '')
    mockPrefersDark(true)
    runBoot()
    expect(attrs()).toEqual({ theme: 'classic95', style: 'bevel', scheme: 'dark' })
  })

  it('ignores a corrupt stored value', () => {
    localStorage.setItem(THEME_STORAGE_KEY, '{not json')
    runBoot()
    expect(attrs()).toEqual({ theme: null, style: null, scheme: null })
  })
})

describe('theme-boot.js and getThemeLayout before any theme is applied', () => {
  it('falls back to the style default for an invalid stored webNav', () => {
    for (const layout of [{ webNav: 'evil' }, 'topbar', null, 7]) {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'x', style: 'social', dark: false, layout }))
      runBoot()
      expect(root.getAttribute('data-nav')).toBe('topbar')
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'x', style: 'flat', dark: false, layout }))
      runBoot()
      expect(root.getAttribute('data-nav')).toBeNull()
    }
  })

  it('agrees with what the boot script drew, including the stored flags', async () => {
    vi.resetModules()
    const fresh = await import('../theme')
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({
        id: 'x',
        style: 'social',
        dark: false,
        layout: { webNav: 'sidebar', webShortcutsColumn: false, webComposerCard: false },
      })
    )
    runBoot()
    expect(root.getAttribute('data-nav')).toBeNull()
    expect(fresh.getThemeLayout()).toEqual({
      webNav: 'sidebar',
      mobileTabBar: 'top',
      webShortcutsColumn: false,
      webComposerCard: false,
    })
  })

  it('follows a server-injected data-nav when nothing is stored', async () => {
    vi.resetModules()
    const fresh = await import('../theme')
    root.setAttribute('data-style', 'flat')
    root.setAttribute('data-nav', 'topbar')
    runBoot()
    expect(fresh.getThemeLayout().webNav).toBe('topbar')
    expect(fresh.getThemeLayout().webComposerCard).toBe(false)
  })
})

describe('forgetTheme', () => {
  it('drops the remembered theme so the next load uses the server default', async () => {
    const { forgetTheme } = await import('../theme')
    localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify({ id: 'social', style: 'flat', dark: false }))
    forgetTheme()
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBeNull()
  })
})

describe('theme engine level', () => {
  it('is high enough for the bevel and glass styles (minClient web 2)', () => {
    expect(WEB_THEME_LEVEL).toBeGreaterThanOrEqual(2)
  })
})

const cssLinks = () => Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[data-theme-css]'))
const sunset = {
  id: 'sunset',
  style: 'flat',
  hasDark: false,
  fellBack: false,
  cssUrl: '/themes/sunset/1.2.0/theme.css',
}

describe('installed theme stylesheet', () => {
  it('has level 4', () => {
    expect(WEB_THEME_LEVEL).toBe(4)
  })

  it('adds one stylesheet link and remembers the cssUrl', () => {
    applyTheme(sunset, { remember: true })
    expect(cssLinks()).toHaveLength(1)
    expect(cssLinks()[0].getAttribute('href')).toBe('/themes/sunset/1.2.0/theme.css')
    expect(attrs().theme).toBe('sunset')
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!).cssUrl).toBe('/themes/sunset/1.2.0/theme.css')
    applyTheme({ ...sunset, cssUrl: '/themes/sunset/1.3.0/theme.css' }, { remember: true })
    expect(cssLinks()).toHaveLength(1)
    expect(cssLinks()[0].getAttribute('href')).toBe('/themes/sunset/1.3.0/theme.css')
  })

  it('removes the link for a built-in theme', () => {
    applyTheme(sunset, { remember: true })
    applyTheme({ id: 'social', style: 'flat', hasDark: false, fellBack: false }, { remember: true })
    expect(cssLinks()).toHaveLength(0)
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!)).not.toHaveProperty('cssUrl')
  })

  it('never links a URL outside /themes/', () => {
    for (const cssUrl of ['https://evil.example/x.css', '//evil.example/x.css', '/uploads/x.css', '/themes/../x.css']) {
      applyTheme({ ...sunset, cssUrl }, { remember: true })
      expect(cssLinks()).toHaveLength(0)
    }
  })

  it('theme-boot inserts the stored link before paint', () => {
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ id: 'sunset', style: 'flat', dark: false, cssUrl: '/themes/sunset/1.2.0/theme.css' })
    )
    runBoot()
    expect(cssLinks()).toHaveLength(1)
    expect(cssLinks()[0].getAttribute('href')).toBe('/themes/sunset/1.2.0/theme.css')
    expect(attrs().theme).toBe('sunset')
  })

  it('theme-boot ignores a stored URL that is not a /themes/ path', () => {
    localStorage.setItem(
      THEME_STORAGE_KEY,
      JSON.stringify({ id: 'sunset', style: 'flat', dark: false, cssUrl: 'https://evil.example/x.css' })
    )
    runBoot()
    expect(cssLinks()).toHaveLength(0)
  })

  it('theme-boot keeps a server-injected link when nothing is remembered', () => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.setAttribute('data-theme-css', '')
    link.setAttribute('href', '/themes/sunset/1.2.0/theme.css')
    document.head.appendChild(link)
    root.setAttribute('data-theme', 'sunset')
    runBoot()
    expect(cssLinks()).toHaveLength(1)
  })
})
