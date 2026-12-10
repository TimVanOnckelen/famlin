import { describe, expect, it } from 'vitest'
import {
  DEFAULT_UI_THEME,
  resolveThemeLayout,
  isCommunityTheme,
  localizedThemeText,
  resolveUiTheme,
  themeAuthorUrl,
  themeScreenshotUrl,
  screenshotsFor,
  setApiBaseUrl,
  setMediaToken,
  type ServerThemes,
  type ThemeOption,
} from '../index'

const theme = (id: string, minClient = { web: 1, mobile: 1 }, extra: Partial<ThemeOption> = {}): ThemeOption => ({
  id,
  style: 'flat',
  minClient,
  hasDark: false,
  ...extra,
})

const themes = (defaultId: string, ...offered: ThemeOption[]): ServerThemes => ({
  default: defaultId,
  offered: [theme('famlin'), ...offered],
})

const resolve = (t: ServerThemes | undefined, userTheme: string | null, level = 1) =>
  resolveUiTheme({ themes: t, userTheme, platform: 'web', level })

describe('resolveUiTheme', () => {
  it('draws famlin on a server without the feature', () => {
    expect(resolve(undefined, null)).toMatchObject({
      id: DEFAULT_UI_THEME,
      style: 'flat',
      hasDark: false,
      fellBack: false,
    })
    expect(resolve(undefined, 'social').fellBack).toBe(true)
  })

  it('uses the member choice when it is offered and drawable', () => {
    const t = themes('famlin', theme('social', undefined, { style: 'bevel', hasDark: true }))
    expect(resolve(t, 'social')).toMatchObject({ id: 'social', style: 'bevel', hasDark: true, fellBack: false })
  })

  it('uses the server default when the member never chose', () => {
    expect(resolve(themes('social', theme('social')), null)).toMatchObject({ id: 'social', fellBack: false })
  })

  it('falls back to the server default when the choice is no longer offered', () => {
    expect(resolve(themes('social', theme('social')), 'glass')).toMatchObject({ id: 'social', fellBack: true })
  })

  it('falls back when this client is too old for the chosen theme', () => {
    const t = themes('famlin', theme('glass', { web: 1, mobile: 3 }))
    expect(resolveUiTheme({ themes: t, userTheme: 'glass', platform: 'mobile', level: 2 })).toMatchObject({
      id: 'famlin',
      fellBack: true,
    })
    expect(resolveUiTheme({ themes: t, userTheme: 'glass', platform: 'web', level: 1 })).toMatchObject({
      id: 'glass',
      fellBack: false,
    })
  })

  it('falls back to famlin when the server default is not drawable either', () => {
    const t = themes('glass', theme('glass', { web: 9, mobile: 9 }))
    expect(resolve(t, null)).toMatchObject({ id: 'famlin', fellBack: false })
  })

  it('never reports a fallback for an explicit famlin choice', () => {
    expect(resolve(themes('social', theme('social')), 'famlin')).toMatchObject({ id: 'famlin', fellBack: false })
  })

  it('treats a missing minClient as not drawable', () => {
    const broken = { id: 'odd', style: 'flat', hasDark: false } as unknown as ThemeOption
    expect(resolve(themes('famlin', broken), 'odd')).toMatchObject({ id: 'famlin', fellBack: true })
  })
})

describe('localizedThemeText', () => {
  const text = { en: 'Classic', nl: 'Klassiek', 'pt-PT': 'Clássico' }
  it('matches exact tag, then primary subtag, then English', () => {
    expect(localizedThemeText(text, 'nl')).toBe('Klassiek')
    expect(localizedThemeText(text, 'pt-BR')).toBe('Clássico')
    expect(localizedThemeText(text, 'fr')).toBe('Classic')
  })
})

describe('resolveUiTheme with installed themes', () => {
  const sunset = theme(
    'sunset',
    { web: 4, mobile: 4 },
    {
      source: 'catalog',
      version: 3,
      packageVersion: '1.2.0',
      cssUrl: '/themes/sunset/1.2.0/theme.css',
    }
  )

  it('carries cssUrl and community for an installed theme', () => {
    expect(resolve(themes('famlin', sunset), 'sunset', 4)).toMatchObject({
      id: 'sunset',
      style: 'flat',
      hasDark: false,
      fellBack: false,
      community: true,
      cssUrl: '/themes/sunset/1.2.0/theme.css',
    })
  })

  it('falls back on a client below level 4', () => {
    expect(resolve(themes('famlin', sunset), 'sunset', 3)).toMatchObject({ id: 'famlin', fellBack: true })
  })

  it('built-ins carry no cssUrl', () => {
    expect(resolve(themes('famlin', theme('social')), 'social')).not.toHaveProperty('cssUrl')
    expect(isCommunityTheme(sunset)).toBe(true)
    expect(isCommunityTheme(theme('social'))).toBe(false)
  })
})

describe('themeAuthorUrl', () => {
  it('links a valid GitHub login and nothing else', () => {
    expect(themeAuthorUrl({ name: 'Jane', github: 'janedoe' })).toBe('https://github.com/janedoe')
    expect(themeAuthorUrl({ name: 'Jane' })).toBeNull()
    expect(themeAuthorUrl(undefined)).toBeNull()
    expect(themeAuthorUrl({ name: 'Jane', github: 'jane/../x' })).toBeNull()
    expect(themeAuthorUrl({ name: 'Jane', github: '-bad' })).toBeNull()
  })
})

describe('resolveThemeLayout', () => {
  it('uses the style defaults when the theme sets no layout', () => {
    expect(resolveThemeLayout('flat')).toEqual({
      webNav: 'sidebar',
      mobileTabBar: 'bottom',
      webShortcutsColumn: false,
      webComposerCard: false,
    })
    expect(resolveThemeLayout('social')).toEqual({
      webNav: 'topbar',
      mobileTabBar: 'top',
      webShortcutsColumn: true,
      webComposerCard: true,
    })
    expect(resolveThemeLayout('glass').mobileTabBar).toBe('floating')
  })

  it('falls back to the flat layout for an unknown style', () => {
    expect(resolveThemeLayout('future')).toEqual(resolveThemeLayout('flat'))
    expect(resolveThemeLayout(undefined)).toEqual(resolveThemeLayout('flat'))
  })

  it('applies valid values and ignores unknown keys and values', () => {
    expect(
      resolveThemeLayout('glass', {
        webNav: 'topbar',
        mobileTabBar: 'sideways',
        webComposerCard: 'yes',
        extra: true,
      })
    ).toEqual({ webNav: 'topbar', mobileTabBar: 'floating', webShortcutsColumn: false, webComposerCard: false })
  })

  it('accepts the dock, rail, header and drawer menus, and falls back for one it does not know', () => {
    for (const webNav of ['dock', 'rail', 'header', 'drawer']) {
      expect(resolveThemeLayout('flat', { webNav }).webNav).toBe(webNav)
    }
    // What an older client does with a menu a newer server sends: the style's own.
    expect(resolveThemeLayout('social', { webNav: 'carousel' }).webNav).toBe('topbar')
  })

  it('is carried by resolveUiTheme', () => {
    const resolved = resolveUiTheme({
      themes: {
        default: 'x',
        offered: [
          { id: 'x', style: 'bevel', minClient: { web: 4, mobile: 4 }, hasDark: false, layout: { webNav: 'topbar' } },
        ],
      },
      userTheme: null,
      platform: 'web',
      level: 4,
    })
    expect(resolved.layout.webNav).toBe('topbar')
    expect(resolved.layout.mobileTabBar).toBe('bottom')
  })
})

describe('theme screenshots', () => {
  const shots = [
    { n: 0, alt: { en: 'Desktop' }, device: 'desktop' as const },
    { n: 1, alt: { en: 'Old catalog' } },
    { n: 2, alt: { en: 'Phone' }, device: 'mobile' as const },
  ]
  it("puts the platform's own device first, keeping the author's order", () => {
    expect(screenshotsFor(shots, 'mobile').map((s) => s.n)).toEqual([2, 0, 1])
    expect(screenshotsFor(shots, 'web').map((s) => s.n)).toEqual([0, 1, 2])
    expect(screenshotsFor(undefined, 'web')).toEqual([])
  })
  it('builds the screenshot URL with the revision and the media token', () => {
    setApiBaseUrl('https://famlin.example/')
    setMediaToken(null)
    expect(themeScreenshotUrl('sun-set', 2, 7)).toBe('https://famlin.example/api/themes/sun-set/screenshots/2?v=7')
    setMediaToken('a b')
    expect(themeScreenshotUrl('sun-set', 0, 1)).toBe(
      'https://famlin.example/api/themes/sun-set/screenshots/0?v=1&token=a%20b'
    )
    setMediaToken(null)
  })
})
