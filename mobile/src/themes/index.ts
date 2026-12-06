import { Appearance } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import { DEFAULT_UI_THEME, resolveUiTheme, type ServerThemes } from '@famlin/api-client'
import { colors, DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { elevation } from '@/constants/elevation'
import { uiStyle, type UiStyle } from '@/constants/uiStyle'
import { THEME_TOKENS } from './generated'

// Member themes on mobile (issue #542). Like per-family branding, a theme
// OVERWRITES `colors`/`radii`/`elevation` in place and so can only apply
// before any screen module is required (BrandedRoot) — a change a member
// makes reaches the app on its next cold start, never live. The same goes for
// the device colour scheme: a theme with a dark variant reads it once, when the
// tokens are applied (cold start), and does not follow a mid-session switch.

// The theme-engine level this app can draw (a theme's minClient.mobile must
// be <= this). Bump it when the app learns to draw something new.
export const MOBILE_THEME_LEVEL = 3

type Shadow = Record<string, unknown>
type ThemeEntry = {
  id: string
  style: string
  colors: Partial<typeof colors>
  dark?: Partial<typeof colors> | null
  radii: Partial<typeof radii>
  elevation: Record<string, { y: number; opacity: number; radius: number; elevation: number }>
}

// Phone-only token values per theme id, layered on the shared theme tokens
// (which also feed web). They follow the owner's phone designs: Famlin 95's
// #c0c0c0 face and #0a0a0a outer edge, Glass's grey pills, Social's badge.
// Radii: Glass cards are 26.
type StyleOverlay = {
  colors: Partial<typeof colors>
  dark?: Partial<typeof colors>
  radii?: Partial<typeof radii>
}
export const MOBILE_STYLE_OVERLAYS: Record<string, StyleOverlay> = {
  classic95: {
    colors: {
      surface: '#c0c0c0',
      textMuted: '#404040',
      bevelLight: '#ffffff',
      bevelSoft: '#dfdfdf',
      bevelShadow: '#808080',
      bevelDark: '#0a0a0a',
      bevelFace: '#c0c0c0',
      bevelWell: '#ffffff',
      titleBarFrom: '#000080',
      titleBarTo: '#1084d0',
      titleBarText: '#ffffff',
      badge: '#c00000',
    },
  },
  social: {
    colors: { badge: '#e41e3f', love: '#f33e58', photoGreen: '#45bd62' },
  },
  glossy07: {
    colors: {
      titleBarText: '#ffffff',
      chipBg: '#e9ecf0',
      loveBg: '#dbe5f8',
      love: '#d70015',
      badge: '#e0201a',
    },
  },
  glass: {
    colors: {
      chipBg: 'rgba(118, 118, 128, 0.12)',
      loveBg: 'rgba(255, 59, 48, 0.12)',
      love: '#d70015',
      tabPillBg: 'rgba(255, 255, 255, 0.8)',
      floatBg: 'rgba(255, 255, 255, 0.55)',
      glassCard: '#ffffff',
      badge: '#ff3b30',
    },
    dark: {
      chipBg: 'rgba(235, 235, 245, 0.16)',
      loveBg: 'rgba(255, 69, 58, 0.2)',
      love: '#ff6961',
      tabPillBg: 'rgba(255, 255, 255, 0.16)',
      floatBg: 'rgba(30, 41, 59, 0.55)',
      glassCard: '#1e293b',
    },
    radii: { feedBlock: 26 },
  },
}

const TOKENS = THEME_TOKENS as unknown as Record<string, ThemeEntry>

const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value))

export const DEFAULT_RADII: Readonly<typeof radii> = Object.freeze({ ...radii })
export const DEFAULT_ELEVATION: Readonly<Record<keyof typeof elevation, Readonly<Shadow>>> = Object.freeze(
  clone(elevation) as Record<keyof typeof elevation, Shadow>
)

let activeId = DEFAULT_UI_THEME
let activeColors: Partial<typeof colors> = {}
let activeScheme: ThemeScheme = 'light'

export type ThemeScheme = 'light' | 'dark'

// 'dark' only while a theme with a dark variant is applied under a dark device
// scheme; drives the status bar and blur tint. Fixed at apply time.
export function getThemeScheme(): ThemeScheme {
  return activeScheme
}

function deviceScheme(): ThemeScheme {
  try {
    return Appearance.getColorScheme() === 'dark' ? 'dark' : 'light'
  } catch {
    return 'light'
  }
}

export function getActiveThemeId(): string {
  return activeId
}

// The theme's colours on top of today's defaults — what a brand resets to.
export function getThemeBaseColors(): typeof colors {
  return { ...DEFAULT_COLORS, ...activeColors }
}

export function hasThemeTokens(id: string): boolean {
  return Object.prototype.hasOwnProperty.call(TOKENS, id)
}

export function getThemeTokens(id: string): ThemeEntry | null {
  return hasThemeTokens(id) ? TOKENS[id] : null
}

// Restores the defaults, then overlays the theme's tokens. `famlin`, or an id
// this build has no tokens for, is exactly today's look.
export function applyThemeTokens(id: string, scheme: ThemeScheme = deviceScheme()) {
  Object.assign(colors, DEFAULT_COLORS)
  Object.assign(radii, DEFAULT_RADII)
  for (const key of Object.keys(DEFAULT_ELEVATION) as (keyof typeof elevation)[]) {
    ;(elevation as Record<string, Shadow>)[key] = clone(DEFAULT_ELEVATION[key])
  }
  uiStyle.current = 'flat'
  activeColors = {}
  activeId = DEFAULT_UI_THEME
  activeScheme = 'light'

  const theme = getThemeTokens(id)
  if (!theme || id === DEFAULT_UI_THEME) return
  activeId = id
  const dark = scheme === 'dark' && theme.dark ? theme.dark : null
  if (dark) activeScheme = 'dark'
  const overlay = MOBILE_STYLE_OVERLAYS[id]
  activeColors = { ...theme.colors, ...overlay?.colors, ...dark, ...(dark ? overlay?.dark : undefined) }
  Object.assign(colors, activeColors)
  Object.assign(radii, theme.radii, overlay?.radii)
  for (const [key, shadow] of Object.entries(theme.elevation)) {
    const existing = (elevation as Record<string, Shadow>)[key]
    if (!existing) continue
    // Tinted presets have no shadowColor (the style sets it from `colors`);
    // keep that, and keep the others' colour.
    const next: Shadow = {}
    if ('shadowColor' in existing) next.shadowColor = existing.shadowColor
    next.shadowOffset = { width: 0, height: shadow.y }
    next.shadowOpacity = shadow.opacity
    next.shadowRadius = shadow.radius
    next.elevation = shadow.elevation
    ;(elevation as Record<string, Shadow>)[key] = next
  }
  uiStyle.current = theme.style as UiStyle
}

// ---- cache -----------------------------------------------------------

// Cached per server + account: `famlin_theme_entries` maps
// `<server>|<userId or ''>` to the resolved theme id; `famlin_theme_last`
// remembers which key the device last used, since a cold start reads this
// before it knows who is signed in. Signed out (or after logout) the key's
// account part is empty: the server default.
const ENTRIES_KEY = 'famlin_theme_entries'
const LAST_KEY = 'famlin_theme_last'

interface LastUsed {
  serverUrl: string
  userId: string | null
}

const normalize = (url: string) => url.trim().replace(/\/+$/, '')

export function themeCacheKey(serverUrl: string, userId: string | null | undefined): string {
  return `${normalize(serverUrl)}|${userId ?? ''}`
}

async function readJson<T>(key: string): Promise<T | null> {
  try {
    const raw = await AsyncStorage.getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

async function writeJson(key: string, value: unknown) {
  try {
    await AsyncStorage.setItem(key, JSON.stringify(value))
  } catch {
    // A failed write only means the next cold start uses the older theme.
  }
}

export async function writeThemeCache(serverUrl: string, userId: string | null | undefined, id: string) {
  const entries = (await readJson<Record<string, { id: string }>>(ENTRIES_KEY)) ?? {}
  entries[themeCacheKey(serverUrl, userId)] = { id }
  await writeJson(ENTRIES_KEY, entries)
  await writeJson(LAST_KEY, { serverUrl: normalize(serverUrl), userId: userId ?? null } satisfies LastUsed)
}

// After logout: the next cold start on this server falls back to the server
// default entry, never the previous account's choice.
export async function forgetThemeAccount() {
  const last = await readJson<LastUsed>(LAST_KEY)
  if (last) await writeJson(LAST_KEY, { serverUrl: last.serverUrl, userId: null } satisfies LastUsed)
}

// Resolves server-info + the member's choice and caches the result for the
// next cold start. Never throws.
export async function cacheResolvedTheme(
  serverUrl: string,
  userId: string | null | undefined,
  themes: ServerThemes | null | undefined,
  userTheme: string | null | undefined
): Promise<string> {
  let id = DEFAULT_UI_THEME
  try {
    const resolved = resolveUiTheme({ themes, userTheme, platform: 'mobile', level: MOBILE_THEME_LEVEL })
    id = resolved.id
    await writeThemeCache(serverUrl, userId, resolved.id)
    if (userId) {
      // Also keep the server default for this server for when signed out.
      const fallback = resolveUiTheme({ themes, userTheme: null, platform: 'mobile', level: MOBILE_THEME_LEVEL })
      const entries = (await readJson<Record<string, { id: string }>>(ENTRIES_KEY)) ?? {}
      entries[themeCacheKey(serverUrl, null)] = { id: fallback.id }
      await writeJson(ENTRIES_KEY, entries)
    }
  } catch {
    // Fail-soft.
  }
  return id
}

// The cached theme id for the remembered server (`serverUrl`), or null.
export async function readCachedThemeId(serverUrl: string | null): Promise<string | null> {
  if (!serverUrl) return null
  const [last, entries] = await Promise.all([
    readJson<LastUsed>(LAST_KEY),
    readJson<Record<string, { id: string }>>(ENTRIES_KEY),
  ])
  if (!entries) return null
  const userId = last && normalize(last.serverUrl) === normalize(serverUrl) ? last.userId : null
  return entries[themeCacheKey(serverUrl, userId)]?.id ?? entries[themeCacheKey(serverUrl, null)]?.id ?? null
}

// Cold start (BrandedRoot, before loadCachedBranding and before App).
export async function loadCachedTheme(serverUrl: string | null) {
  try {
    const id = await readCachedThemeId(serverUrl)
    if (id) applyThemeTokens(id)
  } catch {
    // Fail-soft: today's look.
  }
}
