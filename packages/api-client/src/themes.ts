import { api } from './client'
import { FLAT_LAYOUT, resolveThemeLayout, type ThemeLayout } from './themeLayout'

export type { ThemeLayout, WebNav } from './themeLayout'
export { STYLE_LAYOUT_DEFAULTS, THEME_LAYOUT_KEYS, WEB_NAV_VALUES, resolveThemeLayout } from './themeLayout'

// Opt-in member themes (issue #542, server feature `uiThemes`). A member's
// choice lives on their account (`User.uiTheme`, `null` = the server
// default); the admin decides which themes are offered and which one is the
// default. Every client resolves the theme to draw with resolveUiTheme(), so
// web and mobile fall back in exactly the same way.

// The theme that is today's Famlin look. Always offered, always drawable,
// and the last fallback everywhere — never renamed.
export const DEFAULT_UI_THEME = 'famlin'

export interface ThemeAuthor {
  name: string
  // A GitHub login: the profile link is https://github.com/<github>.
  github?: string
}

const GITHUB_LOGIN_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/

// The author's GitHub profile, or null when no (valid) login is given.
export function themeAuthorUrl(author: ThemeAuthor | undefined): string | null {
  return author?.github && GITHUB_LOGIN_RE.test(author.github) ? `https://github.com/${author.github}` : null
}

export type ThemePlatform = 'web' | 'mobile'

// The lowest theme-engine level of each client that can draw a theme. A
// client knows its own level (WEB_THEME_LEVEL on web, the mobile app's own
// constant) and hides themes that need a higher one.
export type ThemeMinClient = Record<ThemePlatform, number>

// What a client needs to decide whether, and how, it can draw a theme.
// Carried by GET /api/auth/server-info's `themes.offered`, which is public so
// signed-out pages can use the server default.
export interface ThemeOption {
  id: string
  // Which built-in style the theme draws with: 'flat' | 'bevel' | 'gloss' |
  // 'glass'. A plain string: a newer server may name a style this client
  // doesn't know, which minClient then hides.
  style: string
  minClient: ThemeMinClient
  // Whether the theme has a dark variant (drawn when the device prefers dark).
  hasDark: boolean
  // Theme catalogs (feature `themeCatalogs`): 'builtin' ships with the app,
  // 'catalog' was installed by an admin from a catalog. Absent = built-in.
  source?: 'builtin' | 'catalog'
  // Installed themes only: an integer revision that changes on every
  // install/update, the package's semver and the path of the generated
  // stylesheet (web draws it with a <link>).
  version?: number
  packageVersion?: string
  cssUrl?: string
  // Who made the theme (`famlin`: Famlin itself). Optional.
  author?: ThemeAuthor
  // Where the navigation sits (feature `themeLayouts`): the theme's layout
  // with the style's defaults already filled in by the server. Absent on an
  // older server: resolveThemeLayout() then uses the style's defaults.
  layout?: Partial<ThemeLayout>
}

// The mobile token set of an installed theme (what the generator writes to
// mobile/src/themes/generated/<id>.ts). Loosely typed on purpose: the app
// validates the shape before using it.
export interface ThemeTokens {
  id: string
  style: string
  colors: Record<string, string>
  dark: Record<string, string> | null
  radii: Record<string, number>
  elevation: Record<string, { y: number; opacity: number; radius: number; elevation: number }>
}

export interface ServerThemes {
  default: string
  offered: ThemeOption[]
}

// A theme as the store lists it (GET /api/themes).
export interface ThemeSummary extends ThemeOption {
  // The theme's integer revision (an installed theme's: install/update counter).
  version: number
  // Installed themes only, and only in GET /api/themes (not server-info).
  tokens?: ThemeTokens
  // Localised text, keyed by language code; `en` is always present.
  name: Record<string, string>
  description: Record<string, string>
  tags: string[]
}

export interface ThemeCatalog {
  default: string
  offered: ThemeSummary[]
}

// Only on servers that list `uiThemes`: check serverSupports() first.
export async function fetchThemes(): Promise<ThemeCatalog> {
  // requires-feature: uiThemes
  const response = await api.get<ThemeCatalog>('/themes')
  return response.data
}

export interface ResolvedTheme {
  id: string
  style: string
  hasDark: boolean
  // True when the member picked a theme this device won't draw (no longer
  // offered, or too new for this client), so the UI can say why.
  fellBack: boolean
  // Installed (catalog) themes only: the stylesheet path web draws.
  cssUrl?: string
  // True for an installed (catalog) theme.
  community?: boolean
  // Where the menus go (always complete, see resolveThemeLayout()).
  layout: ThemeLayout
}

const FAMLIN: ResolvedTheme = {
  id: DEFAULT_UI_THEME,
  style: 'flat',
  hasDark: false,
  fellBack: false,
  layout: { ...FLAT_LAYOUT },
}

// The theme to draw: the member's own choice if it is still offered and this
// client can draw it, otherwise the server default, otherwise `famlin`.
// `themes` is server-info's `themes` (absent on a server without the
// feature); `userTheme` is `User.uiTheme` (`null`/`undefined` when signed out
// or never chosen). Never rewrites anything: a removed theme just falls back.
export function resolveUiTheme(options: {
  themes: ServerThemes | null | undefined
  userTheme: string | null | undefined
  platform: ThemePlatform
  level: number
}): ResolvedTheme {
  const { themes, userTheme, platform, level } = options
  const pick = (id: string | null | undefined) => {
    if (!id) return null
    const theme = themes?.offered.find((t) => t.id === id)
    if (!theme || (theme.minClient?.[platform] ?? Infinity) > level) return null
    return theme
  }
  const chosen = pick(userTheme) ?? pick(themes?.default)
  const fellBack = !!userTheme && chosen?.id !== userTheme && userTheme !== DEFAULT_UI_THEME
  if (!chosen) return { ...FAMLIN, layout: { ...FLAT_LAYOUT }, fellBack }
  const community = chosen.source === 'catalog'
  return {
    id: chosen.id,
    style: chosen.style,
    hasDark: chosen.hasDark,
    fellBack,
    layout: resolveThemeLayout(chosen.style, chosen.layout),
    ...(community ? { community: true, ...(chosen.cssUrl ? { cssUrl: chosen.cssUrl } : {}) } : {}),
  }
}

// True for a theme an admin installed from a catalog.
export function isCommunityTheme(theme: { source?: string } | null | undefined): boolean {
  return theme?.source === 'catalog'
}

// A theme's name or description in `language`, matched like the apps'
// i18n: exact tag, then the primary subtag, then English.
export function localizedThemeText(text: Record<string, string>, language: string): string {
  if (text[language]) return text[language]
  const primary = language.split('-')[0]
  const match = Object.keys(text).find((key) => key.split('-')[0] === primary)
  return (match && text[match]) || text.en || Object.values(text)[0] || ''
}
