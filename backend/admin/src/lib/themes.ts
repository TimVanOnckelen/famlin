// Pure helpers for the Themes page (kept free of React so node:test can run them).

// The theme every member can always use; the server adds it to `offered`.
export const ALWAYS_OFFERED_THEME = 'famlin'

// The official Famlin theme catalog: a GitHub repository whose latest release
// lists the community-reviewed themes (Social, Classic 95, Glass, Glossy '07).
export const OFFICIAL_THEME_CATALOG = { owner: 'TimVanOnckelen', repo: 'famlin-themes' } as const

// Whether `catalogs` already contains the official catalog (GitHub names are
// case-insensitive).
export function hasOfficialCatalog(catalogs: { owner: string; repo: string }[]): boolean {
  return catalogs.some(
    (c) =>
      c.owner.toLowerCase() === OFFICIAL_THEME_CATALOG.owner.toLowerCase() &&
      c.repo.toLowerCase() === OFFICIAL_THEME_CATALOG.repo.toLowerCase()
  )
}

export interface ThemesChoice {
  offered: string[]
  default: string
}

// Picks the text for `language` (exact tag, then primary subtag, then `en`,
// then any value, then the id) from a localized map.
export function localizedText(map: Record<string, string> | undefined, language: string, fallback: string): string {
  if (!map) return fallback
  const primary = language.split('-')[0]
  return map[language] ?? map[primary] ?? map.en ?? Object.values(map)[0] ?? fallback
}

// `famlin` is always part of the offered list, whatever the server returned.
export function normalizeChoice(choice: ThemesChoice): ThemesChoice {
  const offered = [...new Set([ALWAYS_OFFERED_THEME, ...choice.offered])]
  return { offered, default: offered.includes(choice.default) ? choice.default : ALWAYS_OFFERED_THEME }
}

// Ticks or unticks a theme. `famlin` cannot be unticked, and a default whose
// theme is unticked falls back to `famlin` so the body is never rejected.
export function toggleOffered(choice: ThemesChoice, id: string, offered: boolean): ThemesChoice {
  if (id === ALWAYS_OFFERED_THEME) return choice
  const list = offered ? [...new Set([...choice.offered, id])] : choice.offered.filter((existing) => existing !== id)
  return normalizeChoice({
    offered: list,
    default: choice.default === id && !offered ? ALWAYS_OFFERED_THEME : choice.default,
  })
}

// Same selection regardless of order.
export function sameChoice(a: ThemesChoice, b: ThemesChoice): boolean {
  const left = [...a.offered].sort()
  const right = [...b.offered].sort()
  return a.default === b.default && left.length === right.length && left.every((id, i) => id === right[i])
}

// Offered themes in the registry's order, for the PUT body.
export function buildSaveBody(choice: ThemesChoice, availableIds: string[]): ThemesChoice {
  const normalized = normalizeChoice(choice)
  return {
    offered: availableIds.filter((id) => normalized.offered.includes(id)),
    default: normalized.default,
  }
}

const KNOWN_ERROR_CODES = ['unknownTheme', 'themeNotOffered']

// i18n key suffix for a PUT /themes error code, else null (show the message).
export function themeErrorKey(code: string | undefined): string | null {
  return code && KNOWN_ERROR_CODES.includes(code) ? code : null
}

// ---- theme catalogs (GitHub releases) ----------------------------------

const CATALOG_ERROR_CODES = ['catalogNotFound', 'catalogUnauthorized', 'catalogInvalid', 'catalogNetwork']

// i18n key suffix for a catalog error code (the API's 400 `code`, or a
// catalog's stored `lastError`), else null (show the message, if any).
export function catalogErrorKey(code: string | null | undefined): string | null {
  return code && CATALOG_ERROR_CODES.includes(code) ? code : null
}

// Accepts `owner/repo` or a github.com URL to the repository; null when it is
// neither. Only the shape is checked here, the server resolves the release.
export function parseCatalogRepo(input: string): { owner: string; repo: string } | null {
  let value = input.trim()
  const url = /^https?:\/\/(?:www\.)?github\.com\/(.+)$/i.exec(value)
  if (url) value = url[1]
  value = value.replace(/\.git$/i, '').replace(/\/+$/, '')
  const parts = value.split('/')
  if (parts.length !== 2) return null
  const [owner, repo] = parts
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner)) return null
  if (!/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === '.' || repo === '..') return null
  return { owner, repo }
}

// -1/0/1 for two dotted versions (`1.2.0`, `v1.10`); numeric parts compare
// numerically, a missing part counts as 0, anything non-numeric as 0.
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) =>
    v
      .replace(/^v/i, '')
      .split(/[.+-]/)
      .map((x) => Number.parseInt(x, 10) || 0)
  const left = parts(a)
  const right = parts(b)
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0)
    if (diff !== 0) return diff < 0 ? -1 : 1
  }
  return 0
}

export type CatalogThemeAction = 'install' | 'update' | 'installed'

// What a catalog theme row offers: install when it isn't installed, update
// when the server flagged `availableVersion` (else when the catalog has a
// newer version than the installed one).
export function catalogThemeAction(theme: {
  version: string
  installedVersion: string | null
  availableVersion?: string | null
}): CatalogThemeAction {
  if (!theme.installedVersion) return 'install'
  if (theme.availableVersion) return 'update'
  return compareVersions(theme.installedVersion, theme.version) < 0 ? 'update' : 'installed'
}

// The version an Update installs.
export function catalogUpdateVersion(theme: { version: string; availableVersion?: string | null }): string {
  return theme.availableVersion || theme.version
}

export type CatalogStatus = 'error' | 'ok' | 'pending'

export function catalogStatus(catalog: { lastError: string | null; lastCheckedAt: string | null }): CatalogStatus {
  if (catalog.lastError) return 'error'
  return catalog.lastCheckedAt ? 'ok' : 'pending'
}

// The body for PATCH /theme-catalogs/:id when the admin changes the token:
// `null` removes it, a non-blank string replaces it, blank keeps it (omitted).
export function tokenPatch(token: string | null): { token?: string | null } {
  if (token === null) return { token: null }
  const trimmed = token.trim()
  return trimmed ? { token: trimmed } : {}
}

// The admin-only route serving one stored screenshot of a catalog theme.
export function themeScreenshotPath(catalogId: string, themeId: string, n: number): string {
  return `/api/admin/theme-catalogs/${encodeURIComponent(catalogId)}/themes/${encodeURIComponent(themeId)}/screenshots/${n}`
}

// Moves through a screenshot gallery, wrapping at both ends.
export function stepScreenshot(index: number, total: number, delta: 1 | -1): number {
  return total <= 0 ? 0 : (index + delta + total) % total
}
