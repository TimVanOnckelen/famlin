import AsyncStorage from '@react-native-async-storage/async-storage'
import type { Branding } from '@famlin/api-client'
import { colors, DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { elevation } from '@/constants/elevation'
import { uiLayout, uiStyle } from '@/constants/uiStyle'
import { applyBrandingToColors } from '@/branding'
import {
  applyThemeTokens,
  getThemeScheme,
  MOBILE_THEME_LEVEL,
  DEFAULT_ELEVATION,
  DEFAULT_RADII,
  forgetThemeAccount,
  loadCachedTheme,
  cacheResolvedTheme,
  validateThemeTokens,
  readCachedThemeId,
  themeCacheKey,
  writeThemeCache,
} from '@/themes'
import { applyFixtureTheme, fixtureTokens } from '@/themes/fixtureThemes'

const SERVER = 'https://family.example.com'

const plum = {
  name: 'The Janssens',
  palette: {
    primary: '#7b3f8c',
    primaryDark: '#632874',
    primaryLight: '#955ea5',
    primaryTint: '#f7e8fb',
    bg: '#f9f3fa',
    loginBgFrom: '#f9f3fa',
    loginBgTo: '#f7e8fb',
  },
  semantic: {
    ...{ accent: '#ed835e', updateBg: '#fbe2d4', circle: '#ed835e', circleDark: '#a8482c', circleTint: '#fdeae2' },
    milestone: '#eeb154',
    milestoneBg: '#fff3dd',
    milestoneText: '#5c3d0a',
    milestoneDivider: '#eccf94',
    trip: '#1f7fa3',
    tripDark: '#1a6484',
    tripBg: '#eef7fb',
    tripTint: '#dcf0f7',
    tripBorder: '#bfe1ec',
  },
} as unknown as Branding

beforeEach(async () => {
  applyThemeTokens('famlin')
  applyBrandingToColors(null)
  await AsyncStorage.clear()
})

describe('applyThemeTokens', () => {
  it("famlin and unknown ids are exactly today's values", () => {
    applyFixtureTheme('social')
    applyThemeTokens('famlin')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect({ ...radii }).toEqual({ ...DEFAULT_RADII })
    expect(JSON.parse(JSON.stringify(elevation))).toEqual(JSON.parse(JSON.stringify(DEFAULT_ELEVATION)))
    expect(radii.card).toBe(16)
    expect(elevation.card).toEqual({
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.06,
      shadowRadius: 4,
      elevation: 2,
    })
    applyFixtureTheme('social')
    applyThemeTokens('does-not-exist')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect(uiStyle.current).toBe('flat')
    expect(colors.feedGap).toBe(DEFAULT_COLORS.bg)
  })

  it('social overlays colours, radii and elevation, keeping shadowColor and tinted presets', () => {
    applyFixtureTheme('social')
    expect(colors.primary).toBe('#1a6fe8')
    expect(colors.bg).toBe('#f0f2f5')
    expect(colors.danger).toBe(DEFAULT_COLORS.danger)
    expect(radii.card).toBe(8)
    expect(radii.pill).toBe(100)
    expect(uiStyle.current).toBe('social')
    expect(radii.feedBlock).toBe(0)
    expect(colors.feedGap).toBe('#c9ccd1')
    expect(colors.iconButtonBg).toBe('#e4e6eb')
    expect(elevation.card).toEqual({
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.2,
      shadowRadius: 2,
      elevation: 1,
    })
    // Untouched preset stays default; tinted presets never gain a shadowColor.
    expect(elevation.panel).toEqual(DEFAULT_ELEVATION.panel)
    expect('shadowColor' in elevation.fab).toBe(false)
  })
})

describe('dark scheme and style themes', () => {
  it('levels up to 4', () => expect(MOBILE_THEME_LEVEL).toBe(4))

  it('glossy07 draws the glossy style from the shared tokens', () => {
    applyFixtureTheme('glossy07', 'light')
    expect(uiStyle.current).toBe('glossy')
    expect(colors.primary).toBe('#2c68d9')
    expect(getThemeScheme()).toBe('light')
  })

  it('glass overlays its dark colours only under a dark scheme', () => {
    applyFixtureTheme('glass', 'light')
    expect(colors.bg).toBe('#e9ecfb')
    expect(getThemeScheme()).toBe('light')
    expect(uiStyle.current).toBe('glass')
    applyFixtureTheme('glass', 'dark')
    expect(colors.bg).toBe('#111827')
    expect(colors.textBody).toBe('#e2e8f0')
    expect(colors.glassFrom).toBe('#0f172a')
    expect(getThemeScheme()).toBe('dark')
    applyThemeTokens('famlin', 'dark')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect(getThemeScheme()).toBe('light')
  })

  it('a theme without a dark variant stays light under a dark scheme', () => {
    applyFixtureTheme('classic95', 'dark')
    expect(getThemeScheme()).toBe('light')
    expect(uiStyle.current).toBe('bevel')
    expect(colors.bevelLight).toBe('#ffffff')
    expect(radii.pill).toBe(0)
    expect(elevation.card.shadowOpacity).toBe(0)
  })

  it('a brand never replaces the glass neutrals or style keys', () => {
    applyFixtureTheme('glass', 'light')
    applyBrandingToColors(plum)
    expect(colors.primary).toBe('#7b3f8c')
    expect(colors.bg).toBe('#e9ecfb')
    expect(colors.surface).toBe('rgba(255, 255, 255, 0.62)')
    expect(colors.glassTo).toBe('#f3e3ff')
  })
})

describe('branding under a theme', () => {
  it('under social, a brand replaces the primary family but not the neutrals', () => {
    applyFixtureTheme('social')
    applyBrandingToColors(plum)
    expect(colors.primary).toBe('#7b3f8c')
    expect(colors.trip).toBe('#1f7fa3')
    expect(colors.bg).toBe('#f0f2f5')
    expect(colors.loginBgTo).toBe('#f0f2f5')
    expect(colors.border).toBe('#ced0d4')
    expect(colors.textBody).toBe('#050505')
    applyBrandingToColors(null)
    expect(colors.primary).toBe('#1a6fe8') // back to the theme base
    expect(colors.bg).toBe('#f0f2f5')
  })

  it('under famlin, the brand still replaces bg as before', () => {
    applyBrandingToColors(plum)
    expect(colors.bg).toBe('#f9f3fa')
  })
})

describe('theme cache', () => {
  it('is keyed by server + account', async () => {
    expect(themeCacheKey(`${SERVER}/`, 'u1')).toBe(`${SERVER}|u1`)
    expect(themeCacheKey(SERVER, null)).toBe(`${SERVER}|`)

    await writeThemeCache(SERVER, null, 'famlin')
    await writeThemeCache(SERVER, 'u1', 'social')
    expect(await readCachedThemeId(SERVER)).toBe('social')
    expect(await readCachedThemeId('https://other.example')).toBeNull()

    await forgetThemeAccount() // logout: server default again
    expect(await readCachedThemeId(SERVER)).toBe('famlin')
  })

  it('applies the cached theme at cold start', async () => {
    await writeThemeCache(SERVER, 'u1', 'social', { version: 1, tokens: fixtureTokens('social') })
    await loadCachedTheme(null)
    expect(colors.primary).toBe(DEFAULT_COLORS.primary)
    await loadCachedTheme(SERVER)
    expect(colors.primary).toBe('#1a6fe8')
  })
})

describe('phone-design overlays (Social, Famlin 95, Glass)', () => {
  afterEach(() => applyThemeTokens('famlin'))

  it("the bevel style supplies the design's grey face, soft edge, well and title bar; the package's own colours win", () => {
    applyFixtureTheme('classic95', 'light')
    expect(colors).toMatchObject({
      // From the style (the package never carries them).
      bevelSoft: '#dfdfdf',
      titleBarFrom: '#000080',
      titleBarTo: '#1084d0',
      // From the package.
      surface: '#d4d0c8',
      bevelLight: '#ffffff',
      bevelShadow: '#808080',
      bevelDark: '#404040',
      // Derived from the package's surface, so face and surface match.
      bevelFace: '#d4d0c8',
      bevelWell: '#d4d0c8',
    })
    expect(uiStyle.current).toBe('bevel')
  })

  it("Glass uses the design's grey pill fill, its card radius and a dark variant", () => {
    applyFixtureTheme('glass', 'light')
    expect(colors.chipBg).toBe('rgba(118, 118, 128, 0.12)')
    expect(colors.loveBg).toBe('rgba(255, 59, 48, 0.12)')
    expect(colors.glassCard).toBe('#ffffff')
    expect(radii.feedBlock).toBe(22) // the package's own value wins over the style's 26
    applyFixtureTheme('glass', 'dark')
    expect(colors.glassCard).not.toBe('#ffffff')
    expect(colors.chipBg).not.toBe('rgba(118, 118, 128, 0.12)')
  })

  it('Social gets its red badge and love colour', () => {
    applyFixtureTheme('social', 'light')
    expect(colors).toMatchObject({ badge: '#e41e3f', love: '#f33e58' })
  })

  it('a brand reset keeps the theme overlay, and famlin carries none of it', () => {
    applyFixtureTheme('classic95', 'light')
    applyBrandingToColors(plum)
    applyBrandingToColors(null)
    expect(colors.bevelDark).toBe('#404040')
    applyThemeTokens('famlin')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect({ ...radii }).toEqual({ ...DEFAULT_RADII })
  })
})

describe('installed (catalog) themes', () => {
  afterEach(() => applyThemeTokens('famlin'))

  const sunsetTokens = {
    id: 'sunset',
    style: 'bevel',
    colors: { primary: '#c2410c', bg: '#fff7ed', surface: '#ffffff', textBody: '#1c1917', bevelDark: '#222222' },
    dark: null,
    radii: { card: 4, pill: 2 },
    elevation: { card: { y: 2, opacity: 0.1, radius: 3, elevation: 2 } },
  }
  const themes = (extra = {}) => ({
    default: 'famlin',
    offered: [
      { id: 'famlin', style: 'flat', minClient: { web: 1, mobile: 1 }, hasDark: false },
      {
        id: 'sunset',
        style: 'bevel',
        minClient: { web: 4, mobile: 4 },
        hasDark: false,
        source: 'catalog' as const,
        version: 2,
        ...extra,
      },
    ],
  })
  const summaries = [
    { ...themes().offered[1], tokens: sunsetTokens, name: { en: 'Sunset' }, description: { en: '' }, tags: [] },
  ]

  it('applies cached tokens at cold start, with the style components of its style', async () => {
    await cacheResolvedTheme(SERVER, 'u1', themes(), 'sunset', summaries as never)
    expect(await readCachedThemeId(SERVER)).toBe('sunset')
    applyThemeTokens('famlin')
    await loadCachedTheme(SERVER)
    expect(colors.primary).toBe('#c2410c')
    expect(colors.bg).toBe('#fff7ed')
    expect(radii.card).toBe(4)
    expect(elevation.card.shadowOpacity).toBe(0.1)
    expect(uiStyle.current).toBe('bevel')
    // The package's own colour wins; structural keys it omits come from the style.
    expect(colors.bevelDark).toBe('#222222')
    expect(colors.titleBarFrom).toBe('#000080')
  })

  it('keeps the cached tokens when server-info alone (no tokens) is refreshed for the same version', async () => {
    await cacheResolvedTheme(SERVER, 'u1', themes(), 'sunset', summaries as never)
    await cacheResolvedTheme(SERVER, 'u1', themes(), 'sunset') // fetchThemes is not available -> cache reused
    expect(await readCachedThemeId(SERVER)).toBe('sunset')
    await loadCachedTheme(SERVER)
    expect(colors.primary).toBe('#c2410c')
  })

  it('caches famlin when an installed theme has no usable tokens', async () => {
    await cacheResolvedTheme(SERVER, 'u1', themes(), 'sunset', [{ ...summaries[0], tokens: { id: 'sunset' } }] as never)
    expect(await readCachedThemeId(SERVER)).toBe('famlin')
  })

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['wrong id', { ...sunsetTokens, id: 'other' }],
    ['unknown style', { ...sunsetTokens, style: 'wobbly' }],
    ['non-string colour', { ...sunsetTokens, colors: { ...sunsetTokens.colors, primary: 5 } }],
    ['no core palette', { ...sunsetTokens, colors: { primary: '#c2410c' } }],
    ['bad radius', { ...sunsetTokens, radii: { card: -1 } }],
    ['bad elevation', { ...sunsetTokens, elevation: { card: { y: 'x' } } }],
    ['colors not an object', { ...sunsetTokens, colors: [] }],
  ])('malformed tokens (%s) fall back to famlin', (_name, tokens) => {
    expect(validateThemeTokens(tokens, 'sunset')).toBeNull()
    applyThemeTokens('sunset', 'light', tokens)
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect({ ...radii }).toEqual({ ...DEFAULT_RADII })
    expect(uiStyle.current).toBe('flat')
  })

  it('tokens can never replace the built-in famlin theme', () => {
    applyThemeTokens('famlin', 'light', {
      ...sunsetTokens,
      id: 'famlin',
      colors: { ...sunsetTokens.colors, primary: '#ff0000' },
    })
    expect(colors.primary).toBe(DEFAULT_COLORS.primary)
  })

  it('draws any id by its style: the same tokens under a new id, glass style, give glass', () => {
    applyThemeTokens('my-glass', 'dark', { ...fixtureTokens('glass'), id: 'my-glass' })
    expect(uiStyle.current).toBe('glass')
    expect(colors.glassCard).toBe('#1e293b')
    expect(getThemeScheme()).toBe('dark')
  })

  it('bundles no tokens of its own: an unknown id without cached tokens is famlin', () => {
    applyThemeTokens('social', 'light')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect(uiStyle.current).toBe('flat')
  })

  it('famlin stays untouched', () => {
    applyThemeTokens('sunset', 'light', sunsetTokens)
    applyThemeTokens('famlin', 'light', sunsetTokens)
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect({ ...radii }).toEqual({ ...DEFAULT_RADII })
  })
})

describe('theme layout', () => {
  afterEach(() => applyThemeTokens('famlin'))

  const flatThemes = (layout?: Record<string, string>) => ({
    default: 'famlin',
    offered: [
      { id: 'famlin', style: 'flat', minClient: { web: 1, mobile: 1 }, hasDark: false },
      {
        id: 'sunset',
        style: 'bevel',
        minClient: { web: 4, mobile: 4 },
        hasDark: false,
        source: 'catalog' as const,
        version: 2,
        ...(layout ? { layout } : undefined),
      },
    ],
  })
  const tokens = {
    id: 'sunset',
    style: 'bevel',
    colors: { primary: '#c2410c', bg: '#fff7ed', surface: '#ffffff', textBody: '#1c1917' },
    dark: null,
    radii: {},
    elevation: {},
  }
  const known = (themes: ReturnType<typeof flatThemes>) =>
    [{ ...themes.offered[1], tokens, name: { en: 'S' }, description: { en: '' }, tags: [] }] as never

  it('defaults to the style layout when nothing is cached', () => {
    applyThemeTokens('sunset', 'light', tokens)
    expect(uiLayout.current.mobileTabBar).toBe('bottom')
    applyThemeTokens('famlin')
    expect(uiLayout.current.mobileTabBar).toBe('bottom')
  })

  it('caches the server layout and applies it at cold start', async () => {
    const themes = flatThemes({ webNav: 'sidebar', mobileTabBar: 'floating' })
    await cacheResolvedTheme(SERVER, 'u1', themes, 'sunset', known(themes))
    applyThemeTokens('famlin')
    await loadCachedTheme(SERVER)
    expect(uiStyle.current).toBe('bevel')
    expect(uiLayout.current.mobileTabBar).toBe('floating')
  })

  it('an older server without layout leaves the style defaults', async () => {
    const themes = flatThemes()
    await cacheResolvedTheme(SERVER, 'u1', themes, 'sunset', known(themes))
    await loadCachedTheme(SERVER)
    expect(uiLayout.current.mobileTabBar).toBe('bottom')
  })

  it('ignores invalid cached layout values', () => {
    applyThemeTokens('sunset', 'light', tokens, { mobileTabBar: 'sideways' } as never)
    expect(uiLayout.current.mobileTabBar).toBe('bottom')
  })
})
