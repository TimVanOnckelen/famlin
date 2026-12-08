import { prisma } from '../db.js'
import { getAllSettings } from './settings.js'
import {
  RUNTIME_THEME_LEVEL,
  STYLE_LEVEL,
  mobileTokens,
  themePackageSchema,
  type CatalogThemeStyle,
} from './themeCatalogs/tokens.js'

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
  style: string
  tags: string[]
  // Lowest theme-engine level of each client that can draw it
  // (WEB_THEME_LEVEL in web/src/utils/theme.ts; mobile's own constant).
  minClient: { web: number; mobile: number }
  hasDark: boolean
  // Localised, keyed by language code (`en` required).
  name: Record<string, string>
  description: Record<string, string>
}

// `famlin` is today's look exactly: its tokens are the defaults in
// web/src/index.css and mobile/src/constants, so it overrides nothing.
export const BUILTIN_THEMES: readonly ThemeDefinition[] = [
  {
    id: DEFAULT_THEME_ID,
    version: 1,
    style: 'flat',
    tags: ['modern'],
    minClient: { web: 1, mobile: 1 },
    hasDark: false,
    name: { en: 'Famlin', nl: 'Famlin', zh: 'Famlin', 'pt-PT': 'Famlin', fr: 'Famlin', es: 'Famlin' },
    description: {
      en: 'The Famlin look: calm teal and soft, rounded cards.',
      nl: 'De look van Famlin: rustig petrol en zachte, afgeronde kaarten.',
      zh: 'Famlin 原本的外观：沉稳的青色和柔和的圆角卡片。',
      'pt-PT': 'O visual do Famlin: azul-petróleo calmo e cartões suaves e arredondados.',
      fr: 'Le style Famlin : un bleu canard apaisant et des cartes douces et arrondies.',
      es: 'El estilo de Famlin: verde azulado sereno y tarjetas suaves y redondeadas.',
    },
  },
  {
    id: 'social',
    version: 1,
    style: 'social',
    tags: ['modern'],
    minClient: { web: 1, mobile: 1 },
    hasDark: false,
    name: { en: 'Social', nl: 'Social', zh: 'Social', 'pt-PT': 'Social', fr: 'Social', es: 'Social' },
    description: {
      en: 'A familiar social-network look: cool grey background, crisp white cards, square corners.',
      nl: 'Een vertrouwde social-networklook: koele grijze achtergrond, strakke witte kaarten, vierkante hoeken.',
      zh: '熟悉的社交网络外观：冷灰色背景、清爽的白色卡片、方正的边角。',
      'pt-PT': 'Um visual familiar de rede social: fundo cinzento frio, cartões brancos nítidos, cantos quadrados.',
      fr: 'Un style de réseau social familier : fond gris froid, cartes blanches nettes, coins carrés.',
      es: 'Un aspecto familiar de red social: fondo gris frío, tarjetas blancas nítidas, esquinas cuadradas.',
    },
  },
  {
    id: 'classic95',
    version: 1,
    style: 'bevel',
    tags: ['retro'],
    minClient: { web: 2, mobile: 2 },
    hasDark: false,
    name: {
      en: 'Classic 95',
      nl: 'Classic 95',
      zh: 'Classic 95',
      'pt-PT': 'Classic 95',
      fr: 'Classic 95',
      es: 'Classic 95',
    },
    description: {
      en: 'A retro desktop look: grey bevelled panels, square corners, navy accents.',
      nl: 'Een retro bureaubladlook: grijze afgeschuinde panelen, vierkante hoeken, marineblauwe accenten.',
      zh: '复古桌面外观：灰色斜面面板、方正的边角、海军蓝点缀。',
      'pt-PT':
        'Um visual retro de ambiente de trabalho: painéis cinzentos com relevo, cantos quadrados, detalhes em azul-marinho.',
      fr: 'Un style de bureau rétro : panneaux gris biseautés, coins carrés, accents bleu marine.',
      es: 'Un aspecto retro de escritorio: paneles grises biselados, esquinas cuadradas, acentos azul marino.',
    },
  },
  {
    id: 'glass',
    version: 1,
    style: 'glass',
    tags: ['modern'],
    minClient: { web: 2, mobile: 2 },
    hasDark: true,
    name: { en: 'Glass', nl: 'Glas', zh: '玻璃', 'pt-PT': 'Vidro', fr: 'Verre', es: 'Cristal' },
    description: {
      en: 'Frosted translucent panels over a soft gradient, with a dark variant.',
      nl: 'Matte, doorschijnende panelen op een zachte kleurverloop, met een donkere variant.',
      zh: '柔和渐变背景上的磨砂半透明面板，并提供深色版本。',
      'pt-PT': 'Painéis translúcidos foscos sobre um gradiente suave, com uma variante escura.',
      fr: 'Des panneaux translucides givrés sur un dégradé doux, avec une variante sombre.',
      es: 'Paneles translúcidos esmerilados sobre un degradado suave, con una variante oscura.',
    },
  },
  {
    id: 'glossy07',
    version: 1,
    style: 'glossy',
    tags: ['retro'],
    // Level 3: clients below it have no `glossy` style sheet, so they would
    // show this theme's blue tokens in the stock layout.
    minClient: { web: 3, mobile: 3 },
    hasDark: false,
    name: {
      en: "Glossy '07",
      nl: "Glossy '07",
      zh: "Glossy '07",
      'pt-PT': "Glossy '07",
      fr: "Glossy '07",
      es: "Glossy '07",
    },
    description: {
      en: 'Shiny buttons, pinstripes and a black tab bar from the first smartphones.',
      nl: 'Glanzende knoppen, krijtstrepen en een zwarte tabbalk, zoals op de eerste smartphones.',
      zh: '闪亮的按钮、细条纹背景和黑色标签栏，来自第一批智能手机的外观。',
      'pt-PT': 'Botões brilhantes, riscas finas e uma barra de separadores preta, como nos primeiros smartphones.',
      fr: 'Des boutons brillants, des rayures fines et une barre d’onglets noire, comme sur les premiers smartphones.',
      es: 'Botones brillantes, rayas finas y una barra de pestañas negra, como en los primeros smartphones.',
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
// /api/themes alike); the mobile tokens are attached only when wanted.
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
    }
    const level = Math.max(RUNTIME_THEME_LEVEL, STYLE_LEVEL[manifest.style] ?? RUNTIME_THEME_LEVEL)
    const parsed = themePackageSchema.safeParse(row.package)
    if (!parsed.success) continue
    const tokens: ThemeDefinition['tokens'] | undefined = withTokens ? mobileTokens(parsed.data) : undefined
    definitions.push({
      id: row.id,
      version: row.revision,
      packageVersion: row.version,
      source: 'catalog',
      style: manifest.style,
      tags: manifest.tags,
      minClient: { web: level, mobile: level },
      hasDark: manifest.hasDark,
      name: manifest.name,
      description: manifest.description,
      cssUrl: `/themes/${row.id}/${row.version}/theme.css`,
      catalogId: row.catalogId,
      availableVersion: row.availableVersion,
      ...(tokens ? { tokens } : {}),
    })
  }
  return definitions
}

// Built-ins first, then installed themes in install order.
export async function getRegistry(withTokens = false): Promise<ThemeDefinition[]> {
  return [...BUILTIN_THEMES, ...(await installedDefinitions(withTokens))]
}

export async function getThemeConfig(registry?: readonly ThemeDefinition[]): Promise<ThemeConfig> {
  return themeConfigFrom(await getAllSettings(), registry ?? (await getRegistry()))
}

const option = (theme: ThemeDefinition) => ({
  id: theme.id,
  style: theme.style,
  minClient: theme.minClient,
  hasDark: theme.hasDark,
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
  ]
    .filter(Boolean)
    .join(' ')
  const out = html.replace(/<html\b([^>]*)>/i, `<html$1 ${attrs}>`)
  // An installed theme also needs its generated stylesheet (what web draws
  // with a <link data-theme-css>), here so the first paint has it.
  if (!theme.cssUrl) return out
  return out.replace(/<\/head>/i, `<link rel="stylesheet" href="${escapeAttr(theme.cssUrl)}" data-theme-css></head>`)
}
