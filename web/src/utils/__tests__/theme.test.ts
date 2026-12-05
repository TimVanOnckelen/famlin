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
  for (const name of ['data-theme', 'data-style', 'data-scheme', 'data-theme-dark']) root.removeAttribute(name)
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

describe('theme-boot.js', () => {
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
