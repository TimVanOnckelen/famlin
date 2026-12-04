import AsyncStorage from '@react-native-async-storage/async-storage'
import type { Branding } from '@famlin/api-client'
import { colors, DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { elevation } from '@/constants/elevation'
import { uiStyle } from '@/constants/uiStyle'
import { applyBrandingToColors } from '@/branding'
import {
  applyThemeTokens,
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
  })

  it('social overlays colours, radii and elevation, keeping shadowColor and tinted presets', () => {
    applyThemeTokens('social')
    expect(colors.primary).toBe('#2563d9')
    expect(colors.bg).toBe('#eff1f4')
    expect(colors.danger).toBe(DEFAULT_COLORS.danger)
    expect(radii.card).toBe(8)
    expect(radii.pill).toBe(100)
    expect(elevation.card).toEqual({
      shadowColor: '#000',
      shadowOffset: { width: 0, height: 1 },
      shadowOpacity: 0.1,
      shadowRadius: 2,
      elevation: 1,
    })
    // Untouched preset stays default; tinted presets never gain a shadowColor.
    expect(elevation.panel).toEqual(DEFAULT_ELEVATION.panel)
    expect('shadowColor' in elevation.fab).toBe(false)
  })
})

describe('branding under a theme', () => {
  it('under social, a brand replaces the primary family but not the neutrals', () => {
    applyThemeTokens('social')
    applyBrandingToColors(plum)
    expect(colors.primary).toBe('#7b3f8c')
    expect(colors.trip).toBe('#1f7fa3')
    expect(colors.bg).toBe('#eff1f4')
    expect(colors.loginBgTo).toBe('#eff1f4')
    expect(colors.border).toBe('#dcdfe4')
    expect(colors.textBody).toBe('#1f2329')
    applyBrandingToColors(null)
    expect(colors.primary).toBe('#2563d9') // back to the theme base
    expect(colors.bg).toBe('#eff1f4')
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
    expect(colors.primary).toBe('#2563d9')
  })
})
