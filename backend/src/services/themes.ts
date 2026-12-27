import { prisma } from '../db.js'
import { getAllSettings } from './settings.js'
import {
  RUNTIME_THEME_LEVEL,
  STYLE_LEVEL,
  mobileTokens,
  themeAuthorSchema,
  type ThemeAuthor,
  themePackageSchema,
  type CatalogThemeStyle,
  type ThemeLayoutOverrides,
  WEB_NAV_VALUES,
} from './themeCatalogs/tokens.js'
import { screenshotInfo, storedScreenshotIndexes, type ScreenshotDevice } from './themeCatalogs/screenshots.js'

// Opt-in member themes (issue #542, server feature `uiThemes`).
//
// A member's choice is `User.uiTheme` (null = the server default); the admin
// picks which themes are offered (`themesOffered`) and the default
// (`themeDefault`). Clients resolve what to draw with resolveUiTheme() in
// @famlin/api-client: the member's theme if it's offered and the device can
// draw it, else the server default, else `famlin`. The server never rewrites
// a user row when a theme stops being offered.
//
// Themes are data only (tokens plus one built-in style), never code or CSS.
// They are built in (listed below) or installed by an admin from a GitHub
// theme catalog (services/themeCatalogs/); both live in one registry, ids
// are stable and never renamed once released, since they're stored on user
// rows. An installed theme is never offered until the admin ticks it.

export const DEFAULT_THEME_ID = 'famlin'

// The built-in styles a theme can draw with. A client that doesn't know a
// style hides the theme via `minClient`.
export const THEME_STYLES = ['flat', 'bevel', 'gloss', 'glass', 'glossy', 'social'] as const

// Where a theme puts the menus (feature `themeLayouts`), independent of its
// style. The same table as STYLE_LAYOUT_DEFAULTS in
// packages/api-client/src/themes.ts: keep in step (pinned by a test).
export interface ThemeLayout {
  webNav: (typeof WEB_NAV_VALUES)[number]
  mobileTabBar: 'bottom' | 'top' | 'floating'
  webShortcutsColumn: boolean
  webComposerCard: boolean
}

const FLAT_LAYOUT: ThemeLayout = {
  webNav: 'sidebar',
  mobileTabBar: 'bottom',
  webShortcutsColumn: false,
  webComposerCard: false,
}

export const STYLE_LAYOUT_DEFAULTS: Record<string, ThemeLayout> = {
  flat: FLAT_LAYOUT,
  social: { webNav: 'topbar', mobileTabBar: 'top', webShortcutsColumn: true, webComposerCard: true },
  bevel: FLAT_LAYOUT,
  glass: { ...FLAT_LAYOUT, mobileTabBar: 'floating' },
  glossy: FLAT_LAYOUT,
}

// The full layout: the style's defaults (flat's for an unknown style)
// overridden by the package's `layout`.
export function resolveLayout(style: string, overrides?: ThemeLayoutOverrides | null): ThemeLayout {
  const base = STYLE_LAYOUT_DEFAULTS[style] ?? FLAT_LAYOUT
  const out: ThemeLayout = { ...base }
  for (const [key, value] of Object.entries(overrides ?? {})) {
    if (value !== undefined) (out as unknown as Record<string, unknown>)[key] = value
  }
  return out
}

export interface ThemeScreenshot {
  n: number
  alt: Record<string, string>
  // Absent when the catalog didn't say (older catalogs).
  device?: ScreenshotDevice
}

export interface ThemeDefinition {
  id: string
  // An integer revision: built-ins' own, installed themes' install/update counter.
  version: number
  // Installed themes: the package's semver (also in cssUrl).
  packageVersion?: string
  // Absent = built-in.
  source?: 'builtin' | 'catalog'
  // Installed themes: the generated stylesheet's path, the catalog it came
  // from, a newer version found by the daily check, and (only when asked
  // for, GET /api/themes) the mobile token object.
  cssUrl?: string
  catalogId?: string | null
  availableVersion?: string | null
  tokens?: ReturnType<typeof mobileTokens>
  // Installed themes, only in GET /api/themes: the stored author screenshots
  // of the installed version, served by GET /api/themes/:id/screenshots/:n.
  screenshots?: ThemeScreenshot[]
  style: string
  // Fully resolved (style defaults plus the package's overrides).
  layout: ThemeLayout
  tags: string[]
  // Lowest theme-engine level of each client that can draw it
  // (WEB_THEME_LEVEL in web/src/utils/theme.ts; mobile's own constant).
  minClient: { web: number; mobile: number }
  hasDark: boolean
  // Who made it (optional; `famlin` is Famlin's own).
  author?: ThemeAuthor
  // Localised, keyed by language code (`en` required).
  name: Record<string, string>
  description: Record<string, string>
}

// `famlin` is the only built-in theme. Every other theme (Social, Classic 95,
// Glass, Glossy '07, ...) is installed from a catalog; the *styles* they pick
// (THEME_STYLES) stay built in. `famlin` is today's look exactly: its tokens are the defaults in
// web/src/index.css and mobile/src/constants, so it overrides nothing.
export const BUILTIN_THEMES: readonly ThemeDefinition[] = [
  {
    id: DEFAULT_THEME_ID,
    version: 1,
    style: 'flat',
    layout: { ...FLAT_LAYOUT },
    tags: ['modern'],
    minClient: { web: 1, mobile: 1 },
    hasDark: false,
    author: { name: 'Famlin' },
    name: {
      en: 'Famlin',
      nl: 'Famlin',
      zh: 'Famlin',
      'pt-PT': 'Famlin',
      'pt-BR': 'Famlin',
      fr: 'Famlin',
      es: 'Famlin',
      ru: 'Famlin',
      de: 'Famlin',
      it: 'Famlin',
    },
    description: {
      en: 'The Famlin look: calm teal and soft, rounded cards.',
      nl: 'De look van Famlin: rustig petrol en zachte, afgeronde kaarten.',
      zh: 'Famlin 原本的外观：沉稳的青色和柔和的圆角卡片。',
      'pt-PT': 'O visual do Famlin: azul-petróleo calmo e cartões suaves e arredondados.',
      'pt-BR': 'O visual do Famlin: azul-petróleo tranquilo e cartões suaves e arredondados.',
      fr: 'Le style Famlin : un bleu canard apaisant et des cartes douces et arrondies.',
      ru: 'Стиль Famlin: спокойные бирюзовые тона и карточки со скруглёнными углами.',
      de: 'Der Famlin-Stil mit sanftem Petrol und abgerundeten Karten.',
      it: 'Lo stile di Famlin con tenui tonalità verde petrolio e schede dagli angoli arrotondati.',
      es: 'El estilo de Famlin: verde azulado sereno y tarjetas suaves y redondeadas.',
    },
  },
]

export function isKnownTheme(id: string, registry: readonly ThemeDefinition[] = BUILTIN_THEMES): boolean {
  return registry.some((theme) => theme.id === id)
}

export interface ThemeConfig {
  // Ids in registry order, `famlin` always first.
  offered: string[]
  default: string
}

// The admin's choice, made safe to use: unknown ids dropped (a theme removed
// from a later release), `famlin` always offered so a member can always go
// back, and a default that isn't offered replaced by `famlin`. An empty
// `themesOffered` (never configured) offers every built-in theme (never an
// installed one: those are opt-in); members still see no change until they
// pick one, since the default stays famlin. `registry` is a parameter so
// installed themes (and tests' unshipped ones) take part.
export function themeConfigFrom(
  settings: { themesOffered: string[]; themeDefault: string },
  registry: readonly ThemeDefinition[] = BUILTIN_THEMES
): ThemeConfig {
  const wanted = settings.themesOffered.length ? new Set(settings.themesOffered) : null
  const offered = registry
    .filter((theme) => theme.id === DEFAULT_THEME_ID || (wanted ? wanted.has(theme.id) : theme.source !== 'catalog'))
    .map((theme) => theme.id)
  const fallback = offered.includes(settings.themeDefault) ? settings.themeDefault : DEFAULT_THEME_ID
  return { offered, default: fallback }
}

// Installed themes as registry entries. Every package is parsed, so a row whose
// package no longer validates is left out of every surface (server-info and
// /api/themes alike); the mobile tokens and the screenshots are attached only
// when wanted (the store's list).
async function installedDefinitions(withTokens: boolean): Promise<ThemeDefinition[]> {
  const rows = await prisma.installedTheme.findMany({
    orderBy: { installedAt: 'asc' },
    select: {
      id: true,
      version: true,
      revision: true,
      manifest: true,
      availableVersion: true,
      catalogId: true,
      package: true,
    },
  })
  const definitions: ThemeDefinition[] = []
  for (const row of rows) {
    const manifest = row.manifest as {
      style: CatalogThemeStyle
      hasDark: boolean
      name: Record<string, string>
      description: Record<string, string>
      tags: string[]
      author?: unknown
      screenshots?: Parameters<typeof screenshotInfo>[0]['screenshots']
    }
    const author = themeAuthorSchema.safeParse(manifest.author)
    const level = Math.max(RUNTIME_THEME_LEVEL, STYLE_LEVEL[manifest.style] ?? RUNTIME_THEME_LEVEL)
    const parsed = themePackageSchema.safeParse(row.package)
    if (!parsed.success) continue
    const tokens: ThemeDefinition['tokens'] | undefined = withTokens ? mobileTokens(parsed.data) : undefined
    // Stored per catalog: none once the catalog is deleted (catalogId null).
    const screenshots =
      withTokens && row.catalogId
        ? (await storedScreenshotIndexes(row.catalogId, row.id, row.version)).map((n) => screenshotInfo(manifest, n))
        : undefined
    definitions.push({
      id: row.id,
      version: row.revision,
      packageVersion: row.version,
      source: 'catalog',
      style: manifest.style,
      layout: resolveLayout(manifest.style, parsed.data.layout),
      tags: manifest.tags,
      minClient: { web: level, mobile: level },
      hasDark: manifest.hasDark,
      ...(author.success ? { author: author.data } : {}),
      name: manifest.name,
      description: manifest.description,
      cssUrl: `/themes/${row.id}/${row.version}/theme.css`,
      catalogId: row.catalogId,
      availableVersion: row.availableVersion,
      ...(tokens ? { tokens } : {}),
      ...(screenshots?.length ? { screenshots } : {}),
    })
  }
  return definitions
}

// Built-ins first, then installed themes in install order. `withTokens` is the
// store's detail: mobile tokens and screenshots.
export async function getRegistry(withTokens = false): Promise<ThemeDefinition[]> {
  return [...BUILTIN_THEMES, ...(await installedDefinitions(withTokens))]
}

export async function getThemeConfig(registry?: readonly ThemeDefinition[]): Promise<ThemeConfig> {
  return themeConfigFrom(await getAllSettings(), registry ?? (await getRegistry()))
}

const option = (theme: ThemeDefinition) => ({
  id: theme.id,
  style: theme.style,
  layout: theme.layout,
  minClient: theme.minClient,
  hasDark: theme.hasDark,
  ...(theme.author ? { author: theme.author } : {}),
  ...(theme.source === 'catalog'
    ? { source: 'catalog' as const, version: theme.version, packageVersion: theme.packageVersion, cssUrl: theme.cssUrl }
    : {}),
})

const summary = (theme: ThemeDefinition) => ({
  ...option(theme),
  version: theme.version,
  name: theme.name,
  description: theme.description,
  tags: theme.tags,
  ...(theme.tokens ? { tokens: theme.tokens } : {}),
  ...(theme.screenshots ? { screenshots: theme.screenshots } : {}),
})

const definitions = (ids: string[], registry: readonly ThemeDefinition[]) =>
  ids.map((id) => registry.find((theme) => theme.id === id)!).filter(Boolean)

// GET /api/auth/server-info's `themes` (public): just what a client needs to
// draw the default, including on signed-out pages.
export function publicThemes(config: ThemeConfig, registry: readonly ThemeDefinition[] = BUILTIN_THEMES) {
  return { default: config.default, offered: definitions(config.offered, registry).map(option) }
}

// GET /api/themes: the store's list (installed themes carry their tokens,
// so load the registry with `withTokens`).
export function themeCatalog(config: ThemeConfig, registry: readonly ThemeDefinition[] = BUILTIN_THEMES) {
  return { default: config.default, offered: definitions(config.offered, registry).map(summary) }
}

// GET /api/admin/themes: every theme this server has, plus the raw choice.
export function adminThemes(config: ThemeConfig, registry: readonly ThemeDefinition[] = BUILTIN_THEMES) {
  return {
    available: registry.map((theme) => ({
      ...summary(theme),
      source: theme.source ?? ('builtin' as const),
      ...(theme.source === 'catalog'
        ? { catalogId: theme.catalogId ?? null, availableVersion: theme.availableVersion ?? null }
        : {}),
    })),
    offered: config.offered,
    default: config.default,
  }
}

const escapeAttr = (v: string) =>
  v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

// Puts the server default on the web SPA's <html> as data-theme/data-style
// (and data-theme-dark when it has a dark variant), so signed-out pages draw
// it with no flash; web/public/theme-boot.js then lets a signed-in member's
// remembered theme take over. `famlin` adds nothing: the page stays
// byte-identical to an install without themes.
export function injectThemeIntoHtml(
  html: string,
  config: ThemeConfig,
  registry: readonly ThemeDefinition[] = BUILTIN_THEMES
): string {
  const theme = registry.find((t) => t.id === config.default)
  if (!theme || theme.id === DEFAULT_THEME_ID) return html
  const attrs = [
    `data-theme="${escapeAttr(theme.id)}"`,
    theme.style !== 'flat' ? `data-style="${escapeAttr(theme.style)}"` : '',
    theme.hasDark ? 'data-theme-dark=""' : '',
    theme.layout.webNav !== 'sidebar' ? `data-nav="${escapeAttr(theme.layout.webNav)}"` : '',
  ]
    .filter(Boolean)
    .join(' ')
  const out = html.replace(/<html\b([^>]*)>/i, `<html$1 ${attrs}>`)
  // An installed theme also needs its generated stylesheet (what web draws
  // with a <link data-theme-css>), here so the first paint has it.
  if (!theme.cssUrl) return out
  return out.replace(/<\/head>/i, `<link rel="stylesheet" href="${escapeAttr(theme.cssUrl)}" data-theme-css></head>`)
}
