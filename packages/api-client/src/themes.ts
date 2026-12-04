import { api } from './client'

// Opt-in member themes (issue #542, server feature `uiThemes`). A member's
// choice lives on their account (`User.uiTheme`, `null` = the server
// default); the admin decides which themes are offered and which one is the
// default. Every client resolves the theme to draw with resolveUiTheme(), so
// web and mobile fall back in exactly the same way.

// The theme that is today's Famlin look. Always offered, always drawable,
// and the last fallback everywhere — never renamed.
export const DEFAULT_UI_THEME = 'famlin'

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
}

export interface ServerThemes {
  default: string
  offered: ThemeOption[]
}

// A theme as the store lists it (GET /api/themes).
export interface ThemeSummary extends ThemeOption {
  version: number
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
}

const FAMLIN: ResolvedTheme = { id: DEFAULT_UI_THEME, style: 'flat', hasDark: false, fellBack: false }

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
  if (!chosen) return { ...FAMLIN, fellBack }
  return { id: chosen.id, style: chosen.style, hasDark: chosen.hasDark, fellBack }
}

// A theme's name or description in `language`, matched like the apps'
// i18n: exact tag, then the primary subtag, then English.
export function localizedThemeText(text: Record<string, string>, language: string): string {
  if (text[language]) return text[language]
  const primary = language.split('-')[0]
  const match = Object.keys(text).find((key) => key.split('-')[0] === primary)
  return (match && text[match]) || text.en || Object.values(text)[0] || ''
}
