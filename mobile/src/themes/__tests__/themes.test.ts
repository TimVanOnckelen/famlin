import AsyncStorage from '@react-native-async-storage/async-storage'
import type { Branding } from '@famlin/api-client'
import { colors, DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { elevation } from '@/constants/elevation'
import { uiStyle } from '@/constants/uiStyle'
import { applyBrandingToColors } from '@/branding'
import {
  applyThemeTokens,
  getThemeScheme,
  MOBILE_THEME_LEVEL,
  DEFAULT_ELEVATION,
  DEFAULT_RADII,
  forgetThemeAccount,
  loadCachedTheme,
  readCachedThemeId,
  themeCacheKey,
  writeThemeCache,
} from '@/themes'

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
    applyThemeTokens('social')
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
    applyThemeTokens('social')
    applyThemeTokens('does-not-exist')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect(uiStyle.current).toBe('flat')
    expect(colors.feedGap).toBe(DEFAULT_COLORS.bg)
  })

  it('social overlays colours, radii and elevation, keeping shadowColor and tinted presets', () => {
    applyThemeTokens('social')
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
  it('levels up to 3', () => expect(MOBILE_THEME_LEVEL).toBe(3))

  it('glossy07 draws the glossy style from the shared tokens', () => {
    applyThemeTokens('glossy07', 'light')
    expect(uiStyle.current).toBe('glossy')
    expect(colors.primary).toBe('#2c68d9')
    expect(getThemeScheme()).toBe('light')
  })

  it('glass overlays its dark colours only under a dark scheme', () => {
    applyThemeTokens('glass', 'light')
    expect(colors.bg).toBe('#e9ecfb')
    expect(getThemeScheme()).toBe('light')
    expect(uiStyle.current).toBe('glass')
    applyThemeTokens('glass', 'dark')
    expect(colors.bg).toBe('#111827')
    expect(colors.textBody).toBe('#e2e8f0')
    expect(colors.glassFrom).toBe('#0f172a')
    expect(getThemeScheme()).toBe('dark')
    applyThemeTokens('famlin', 'dark')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect(getThemeScheme()).toBe('light')
  })

  it('a theme without a dark variant stays light under a dark scheme', () => {
    applyThemeTokens('classic95', 'dark')
    expect(getThemeScheme()).toBe('light')
    expect(uiStyle.current).toBe('bevel')
    expect(colors.bevelLight).toBe('#ffffff')
    expect(radii.pill).toBe(0)
    expect(elevation.card.shadowOpacity).toBe(0)
  })

  it('a brand never replaces the glass neutrals or style keys', () => {
    applyThemeTokens('glass', 'light')
    applyBrandingToColors(plum)
    expect(colors.primary).toBe('#7b3f8c')
    expect(colors.bg).toBe('#e9ecfb')
    expect(colors.surface).toBe('rgba(255, 255, 255, 0.62)')
    expect(colors.glassTo).toBe('#f3e3ff')
  })
})

describe('branding under a theme', () => {
  it('under social, a brand replaces the primary family but not the neutrals', () => {
    applyThemeTokens('social')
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
    await writeThemeCache(SERVER, 'u1', 'social')
    await loadCachedTheme(null)
    expect(colors.primary).toBe(DEFAULT_COLORS.primary)
    await loadCachedTheme(SERVER)
    expect(colors.primary).toBe('#1a6fe8')
  })
})

describe('phone-design overlays (Social, Famlin 95, Glass)', () => {
  afterEach(() => applyThemeTokens('famlin'))

  it("Famlin 95 follows the design's bevel palette and grey face", () => {
    applyThemeTokens('classic95', 'light')
    expect(colors).toMatchObject({
      surface: '#c0c0c0',
      bevelFace: '#c0c0c0',
      bevelLight: '#ffffff',
      bevelSoft: '#dfdfdf',
      bevelShadow: '#808080',
      bevelDark: '#0a0a0a',
      bevelWell: '#ffffff',
      titleBarFrom: '#000080',
      titleBarTo: '#1084d0',
    })
    expect(uiStyle.current).toBe('bevel')
  })

  it("Glass uses the design's grey pill fill, cards of radius 26 and a dark variant", () => {
    applyThemeTokens('glass', 'light')
    expect(colors.chipBg).toBe('rgba(118, 118, 128, 0.12)')
    expect(colors.loveBg).toBe('rgba(255, 59, 48, 0.12)')
    expect(colors.glassCard).toBe('#ffffff')
    expect(radii.feedBlock).toBe(26)
    applyThemeTokens('glass', 'dark')
    expect(colors.glassCard).not.toBe('#ffffff')
    expect(colors.chipBg).not.toBe('rgba(118, 118, 128, 0.12)')
  })

  it('Social gets its red badge and love colour', () => {
    applyThemeTokens('social', 'light')
    expect(colors).toMatchObject({ badge: '#e41e3f', love: '#f33e58' })
  })

  it('a brand reset keeps the theme overlay, and famlin carries none of it', () => {
    applyThemeTokens('classic95', 'light')
    applyBrandingToColors(plum)
    applyBrandingToColors(null)
    expect(colors.bevelDark).toBe('#0a0a0a')
    applyThemeTokens('famlin')
    expect({ ...colors }).toEqual({ ...DEFAULT_COLORS })
    expect({ ...radii }).toEqual({ ...DEFAULT_RADII })
  })
})
