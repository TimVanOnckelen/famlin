import { Appearance } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import {
  DEFAULT_UI_THEME,
  fetchThemes,
  resolveThemeLayout,
  resolveUiTheme,
  type ResolvedTheme,
  type ServerThemes,
  type ThemeLayout,
  type ThemeSummary,
} from '@famlin/api-client'
import { colors, DEFAULT_COLORS } from '@/constants/colors'
import { radii } from '@/constants/radii'
import { elevation } from '@/constants/elevation'
import { DEFAULT_LAYOUT, uiLayout, uiStyle, type UiStyle } from '@/constants/uiStyle'

// Member themes on mobile (issue #542). Like per-family branding, a theme
// OVERWRITES `colors`/`radii`/`elevation` in place and so can only apply
// before any screen module is required (BrandedRoot) — a change a member
// makes reaches the app on its next cold start, never live. The same goes for
// the device colour scheme: a theme with a dark variant reads it once, when the
// tokens are applied (cold start), and does not follow a mid-session switch.

// The theme-engine level this app can draw (a theme's minClient.mobile must
// be <= this). Bump it when the app learns to draw something new.
// 4 = runtime theme tokens: every theme but `famlin` is a catalog theme, drawn
// from tokens the server sends and this app caches (nothing is bundled).
export const MOBILE_THEME_LEVEL = 4

type Shadow = Record<string, unknown>
type ThemeEntry = {
  id: string
  style: string
  colors: Partial<typeof colors>
  dark?: Partial<typeof colors> | null
  radii: Partial<typeof radii>
  elevation: Record<string, { y: number; opacity: number; radius: number; elevation: number }>
}

// Phone-only token values per built-in STYLE (never per theme id: themes come
// from catalogs under ids this app has never heard of), layered under a
// theme's own tokens. They follow the owner's phone designs: the bevel style's
// #c0c0c0 face and #0a0a0a outer edge, glass's grey pills, social's badge.
// Precedence: the package's palette and radii always win; the style overlay
// only supplies structural keys (STYLE_OVERLAY_KEYS) and radii the package
// does not define. For bevel, `bevelFace`/`bevelWell` follow the package's own
// `surface` when it has one, so face and surface are the same grey.
type StyleOverlay = {
  colors: Partial<typeof colors>
  dark?: Partial<typeof colors>
  radii?: Partial<typeof radii>
}
export const MOBILE_STYLE_OVERLAYS: Record<string, StyleOverlay> = {
  bevel: {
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
  glossy: {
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

// ---- catalog theme tokens ---------------------------------------------

const UI_STYLES = ['flat', 'bevel', 'gloss', 'glass', 'glossy', 'social']
const MAX_TOKEN_ENTRIES = 200

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

// Keeps the known keys of `raw` whose values pass `ok`; null when `raw` is not
// an object or any known key holds a bad value (a half-valid theme would draw
// garbage, so the whole theme is rejected instead).
function pickKnown<T>(raw: unknown, known: object, ok: (value: unknown) => value is T): Record<string, T> | null {
  if (!isRecord(raw) || Object.keys(raw).length > MAX_TOKEN_ENTRIES) return null
  const out: Record<string, T> = {}
  for (const key of Object.keys(raw)) {
    if (!Object.prototype.hasOwnProperty.call(known, key)) continue // newer token: ignored
    if (!ok(raw[key])) return null
    out[key] = raw[key] as T
  }
  return out
}

const isColor = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 64
const isRadius = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 200
type Shadow4 = { y: number; opacity: number; radius: number; elevation: number }
const isShadow = (value: unknown): value is Shadow4 =>
  isRecord(value) &&
  ['y', 'opacity', 'radius', 'elevation'].every((k) => typeof value[k] === 'number' && Number.isFinite(value[k]))

// Defensive shape check for tokens that came from the network or the cache.
// Returns a clean ThemeEntry, or null for anything malformed.
export function validateThemeTokens(raw: unknown, expectedId?: string): ThemeEntry | null {
  try {
    if (!isRecord(raw)) return null
    const { id, style } = raw
    if (typeof id !== 'string' || !/^[a-z][a-z0-9-]{1,30}$/.test(id)) return null
    if (expectedId !== undefined && id !== expectedId) return null
    if (typeof style !== 'string' || !UI_STYLES.includes(style)) return null
    const light = pickKnown(raw.colors, DEFAULT_COLORS, isColor)
    const dark = raw.dark == null ? null : pickKnown(raw.dark, DEFAULT_COLORS, isColor)
    const radiiTokens = pickKnown(raw.radii, DEFAULT_RADII, isRadius)
    const shadows = pickKnown(raw.elevation, DEFAULT_ELEVATION, isShadow)
    if (!light || !radiiTokens || !shadows || (raw.dark != null && !dark)) return null
    // Without the core palette a theme would draw unreadable screens.
    for (const key of ['primary', 'bg', 'surface', 'textBody']) if (!(key in light)) return null
    return {
      id,
      style,
      colors: light as Partial<typeof colors>,
      dark: dark as Partial<typeof colors> | null,
      radii: radiiTokens as Partial<typeof radii>,
      elevation: shadows,
    }
  } catch {
    return null
  }
}

// The in-memory tokens of installed themes this session has seen (from the
// theme store's GET /api/themes), so the store can draw their swatches.
const installedTokens = new Map<string, ThemeEntry>()

export function registerInstalledThemes(summaries: ThemeSummary[]) {
  for (const summary of summaries) {
    if (summary.source !== 'catalog' || summary.id === DEFAULT_UI_THEME) continue
    const entry = validateThemeTokens(summary.tokens, summary.id)
    if (entry) installedTokens.set(summary.id, entry)
  }
}

// Structure a theme gets for free from its style: bevel edges and title bars,
// glass pills. Underneath the theme's own colours, so a package always wins;
// only the keys listed here (which the shared tokens never carry) are taken.
const STYLE_OVERLAY_KEYS: Record<string, string[]> = {
  bevel: ['bevelSoft', 'bevelFace', 'bevelWell', 'titleBarFrom', 'titleBarTo', 'titleBarText', 'badge'],
  glossy: ['titleBarText', 'chipBg', 'loveBg', 'love', 'badge'],
  glass: ['chipBg', 'loveBg', 'love', 'tabPillBg', 'floatBg', 'glassCard', 'badge'],
  social: ['badge', 'love', 'photoGreen'],
}

function styleBase(style: string, dark: boolean): Partial<typeof colors> {
  const keys = STYLE_OVERLAY_KEYS[style]
  const overlay = MOBILE_STYLE_OVERLAYS[style]
  if (!keys || !overlay) return {}
  const merged: Record<string, string> = { ...overlay.colors, ...(dark ? overlay.dark : undefined) }
  const out: Record<string, string> = {}
  for (const key of keys) if (key in merged) out[key] = merged[key]
  return out as Partial<typeof colors>
}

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
  return installedTokens.has(id)
}

export function getThemeTokens(id: string): ThemeEntry | null {
  return installedTokens.get(id) ?? null
}

// Restores the defaults, then overlays the theme's tokens. `famlin`, or an id
// whose `cachedTokens` (an installed theme's, from the server) are missing or
// malformed, is exactly today's look.
export function applyThemeTokens(
  id: string,
  scheme: ThemeScheme = deviceScheme(),
  cachedTokens?: unknown,
  layout?: Partial<ThemeLayout>
) {
  Object.assign(colors, DEFAULT_COLORS)
  Object.assign(radii, DEFAULT_RADII)
  for (const key of Object.keys(DEFAULT_ELEVATION) as (keyof typeof elevation)[]) {
    ;(elevation as Record<string, Shadow>)[key] = clone(DEFAULT_ELEVATION[key])
  }
  uiStyle.current = 'flat'
  uiLayout.current = { ...DEFAULT_LAYOUT }
  activeColors = {}
  activeId = DEFAULT_UI_THEME
  activeScheme = 'light'

  if (id === DEFAULT_UI_THEME) return
  const theme = validateThemeTokens(cachedTokens, id)
  if (!theme) return
  activeId = id
  const dark = scheme === 'dark' && theme.dark ? theme.dark : null
  if (dark) activeScheme = 'dark'
  const base = styleBase(theme.style, !!dark) as Record<string, string>
  if (theme.style === 'bevel') {
    const surface = dark?.surface ?? theme.colors.surface
    if (surface) {
      base.bevelFace = surface
      base.bevelWell = surface
    }
  }
  activeColors = { ...base, ...theme.colors, ...dark }
  Object.assign(colors, activeColors)
  Object.assign(radii, MOBILE_STYLE_OVERLAYS[theme.style]?.radii, theme.radii)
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
  uiLayout.current = resolveThemeLayout(theme.style, layout)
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

interface CachedEntry {
  id: string
  // Installed (catalog) themes only: the version these tokens belong to and
  // the tokens themselves, so a cold start can draw them with no network.
  version?: number
  tokens?: unknown
  // The theme's layout as the server sent it (feature `themeLayouts`); absent
  // for a server without it, then the style's defaults apply.
  layout?: Partial<ThemeLayout>
}

export async function writeThemeCache(
  serverUrl: string,
  userId: string | null | undefined,
  id: string,
  installed?: { version?: number; tokens: unknown },
  layout?: Partial<ThemeLayout>
) {
  const entries = (await readJson<Record<string, CachedEntry>>(ENTRIES_KEY)) ?? {}
  entries[themeCacheKey(serverUrl, userId)] = {
    id,
    ...(installed ? { version: installed.version, tokens: installed.tokens } : undefined),
    ...(layout ? { layout } : undefined),
  }
  await writeJson(ENTRIES_KEY, entries)
  await writeJson(LAST_KEY, { serverUrl: normalize(serverUrl), userId: userId ?? null } satisfies LastUsed)
}

// After logout: the next cold start on this server falls back to the server
// default entry, never the previous account's choice.
export async function forgetThemeAccount() {
  const last = await readJson<LastUsed>(LAST_KEY)
  if (last) await writeJson(LAST_KEY, { serverUrl: last.serverUrl, userId: null } satisfies LastUsed)
}

// What to cache for `resolved`: its id, plus the tokens when it is an
// installed theme. Tokens come from `known` (GET /api/themes), else the entry
// already cached for the same id and version, else a fresh GET /api/themes. If
// none yields valid tokens the theme can't be drawn, so famlin is cached.
type InstalledEntry = { version?: number; tokens: unknown }

async function entryFor(
  resolved: ResolvedTheme,
  themes: ServerThemes | null | undefined,
  known: ThemeSummary[] | undefined,
  existing: CachedEntry | undefined
): Promise<{ id: string; installed?: { version?: number; tokens: unknown }; layout?: Partial<ThemeLayout> }> {
  const offered = themes?.offered.find((o) => o.id === resolved.id)
  const layout = offered?.layout ?? known?.find((s) => s.id === resolved.id)?.layout
  if (!resolved.community) return { id: resolved.id, layout }
  const version = themes?.offered.find((o) => o.id === resolved.id)?.version
  const fromList = (list: ThemeSummary[] | undefined): InstalledEntry | null => {
    const hit = list?.find((s) => s.id === resolved.id)
    return hit && validateThemeTokens(hit.tokens, resolved.id)
      ? { version: hit.version ?? version, tokens: hit.tokens }
      : null
  }
  let found: InstalledEntry | null = fromList(known)
  if (
    !found &&
    existing?.id === resolved.id &&
    existing.version === version &&
    validateThemeTokens(existing.tokens, resolved.id)
  ) {
    found = { version: existing.version, tokens: existing.tokens }
  }
  if (!found) {
    try {
      found = fromList((await fetchThemes()).offered)
    } catch {
      // Offline: keep whatever was cached, below.
    }
  }
  if (!found && existing?.id === resolved.id && validateThemeTokens(existing.tokens, resolved.id)) {
    found = { version: existing.version, tokens: existing.tokens }
  }
  return found ? { id: resolved.id, installed: found, layout } : { id: DEFAULT_UI_THEME }
}

// Resolves server-info + the member's choice and caches the result for the
// next cold start. `known` are the summaries of GET /api/themes when the
// caller already has them (they carry an installed theme's tokens). Never throws.
export async function cacheResolvedTheme(
  serverUrl: string,
  userId: string | null | undefined,
  themes: ServerThemes | null | undefined,
  userTheme: string | null | undefined,
  known?: ThemeSummary[]
): Promise<string> {
  let id = DEFAULT_UI_THEME
  try {
    const entries = (await readJson<Record<string, CachedEntry>>(ENTRIES_KEY)) ?? {}
    const resolved = resolveUiTheme({ themes, userTheme, platform: 'mobile', level: MOBILE_THEME_LEVEL })
    const own = await entryFor(resolved, themes, known, entries[themeCacheKey(serverUrl, userId)])
    id = own.id
    await writeThemeCache(serverUrl, userId, own.id, own.installed, own.layout)
    if (userId) {
      // Also keep the server default for this server for when signed out.
      const fallback = resolveUiTheme({ themes, userTheme: null, platform: 'mobile', level: MOBILE_THEME_LEVEL })
      const latest = (await readJson<Record<string, CachedEntry>>(ENTRIES_KEY)) ?? {}
      const dflt = await entryFor(fallback, themes, known, latest[themeCacheKey(serverUrl, null)])
      latest[themeCacheKey(serverUrl, null)] = {
        id: dflt.id,
        ...(dflt.installed ? { version: dflt.installed.version, tokens: dflt.installed.tokens } : undefined),
        ...(dflt.layout ? { layout: dflt.layout } : undefined),
      }
      await writeJson(ENTRIES_KEY, latest)
    }
  } catch {
    // Fail-soft.
  }
  return id
}

// The cached theme for the remembered server (`serverUrl`), or null.
export async function readCachedTheme(serverUrl: string | null): Promise<CachedEntry | null> {
  if (!serverUrl) return null
  const [last, entries] = await Promise.all([
    readJson<LastUsed>(LAST_KEY),
    readJson<Record<string, CachedEntry>>(ENTRIES_KEY),
  ])
  if (!entries) return null
  const userId = last && normalize(last.serverUrl) === normalize(serverUrl) ? last.userId : null
  return entries[themeCacheKey(serverUrl, userId)] ?? entries[themeCacheKey(serverUrl, null)] ?? null
}

export async function readCachedThemeId(serverUrl: string | null): Promise<string | null> {
  return (await readCachedTheme(serverUrl))?.id ?? null
}

// Cold start (BrandedRoot, before loadCachedBranding and before App).
export async function loadCachedTheme(serverUrl: string | null) {
  try {
    const entry = await readCachedTheme(serverUrl)
    if (entry && typeof entry.id === 'string') applyThemeTokens(entry.id, undefined, entry.tokens, entry.layout)
  } catch {
    // Fail-soft: today's look.
  }
}
