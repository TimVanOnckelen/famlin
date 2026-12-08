import { z } from 'zod'

// Theme tokens: the schema an installed theme package is validated against,
// the contrast rules, and the CSS / mobile-token generators.
//
// The generators are a deliberate PORT of packages/design-tokens/scripts/
// themes.mjs (renderThemeCss / renderThemeTs), not an import: the production
// image ships backend/dist only, so the package isn't reachable at runtime.
// tests/theme-catalogs-parity.test.ts runs every built-in theme JSON through
// both and compares them with the committed files, so the two can't drift.
// The contrast rules likewise mirror packages/design-tokens/tests/
// themes.test.mjs.

// ---------------------------------------------------------------------------
// Schema. Everything that ends up in a stylesheet or a generated TS file is
// matched against a strict grammar: a package is untrusted input, so no value
// can carry a `;`, `}`, quote, `url(` or any other way out of its declaration.
// ---------------------------------------------------------------------------

export const THEME_STYLES = ['flat', 'social', 'bevel', 'glass', 'glossy'] as const
export type CatalogThemeStyle = (typeof THEME_STYLES)[number]

// Lowest client theme-engine level that can draw each built-in style (the
// built-in registry in services/themes.ts uses the same numbers).
export const STYLE_LEVEL: Record<CatalogThemeStyle, number> = { flat: 1, social: 1, bevel: 2, glass: 2, glossy: 3 }
// Level 4 = "runtime theme tokens": clients that can draw an installed theme.
export const RUNTIME_THEME_LEVEL = 4

export const THEME_ID_RE = /^[a-z][a-z0-9-]{1,30}$/
export const THEME_VERSION_RE = /^\d{1,6}\.\d{1,6}\.\d{1,6}(-[0-9A-Za-z][0-9A-Za-z.-]{0,20})?$/
export const FONT_ASSET_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,80}\.woff2$/
export const FONT_LICENSES = ['OFL-1.1', 'Apache-2.0', 'MIT', 'CC0-1.0'] as const
export const THEME_TAGS = ['modern', 'retro', 'dark', 'colourful', 'minimal'] as const

const HEX = /^#[0-9a-fA-F]{6}$/
const RGBA = /^rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d{1,3}|1\.0{1,3}))?\s*\)$/
const hexColor = z.string().regex(HEX)
const anyColor = z
  .string()
  .max(40)
  .refine((v) => HEX.test(v) || RGBA.test(v))

const CORE_COLORS = {
  primary: hexColor,
  primaryDark: hexColor,
  primaryLight: hexColor,
  primaryTint: hexColor,
  primaryBorder: anyColor,
  bg: hexColor,
  loginBgFrom: hexColor,
  loginBgTo: hexColor,
  surface: anyColor,
  border: anyColor,
  textMuted: hexColor,
  textBody: hexColor,
  textTitle: hexColor,
}
// Optional, style-specific colours (the generator knows what to do with each).
const STYLE_COLORS = {
  bevelLight: hexColor.optional(),
  bevelShadow: hexColor.optional(),
  bevelDark: hexColor.optional(),
  glassFrom: hexColor.optional(),
  glassTo: hexColor.optional(),
  glassBorder: anyColor.optional(),
  feedGap: hexColor.optional(),
  iconButtonBg: hexColor.optional(),
}
const colorSet = z.strictObject({ ...CORE_COLORS, ...STYLE_COLORS })

const radius = z.number().min(0).max(200)
const webShape = z.strictObject({
  sm: radius,
  input: radius,
  md: radius,
  lg: radius,
  pill: radius.optional(),
})
const mobileShape = z.strictObject({
  s: radius,
  sm: radius,
  input: radius,
  md: radius,
  card: radius,
  lg: radius,
  feedBlock: radius,
  xl: radius,
  xxl: radius,
  xxxl: radius,
  pill: radius.optional(),
})

const LENGTH = String.raw`-?\d{1,3}(?:\.\d{1,2})?(?:px)?`
const SHADOW_COLOR = String.raw`(?:#[0-9a-fA-F]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(?:,\s*(?:0|1|0?\.\d{1,3})\s*)?\))`
const SHADOW_LAYER = String.raw`(?:inset\s+)?${LENGTH}(?:\s+${LENGTH}){1,3}\s+${SHADOW_COLOR}`
const SHADOW_RE = new RegExp(String.raw`^(?:none|${SHADOW_LAYER}(?:\s*,\s*${SHADOW_LAYER}){0,3})$`)
const shadow = z.string().max(300).regex(SHADOW_RE)

const nativeShadow = z.strictObject({
  y: z.number().min(-100).max(100),
  opacity: z.number().min(0).max(1),
  radius: z.number().min(0).max(100),
  elevation: z.number().min(0).max(50),
})

// A font-family list: bare identifiers or quoted names, nothing else.
const FONT_ITEM =
  /^(?:'[A-Za-z0-9][A-Za-z0-9 _-]{0,40}'|"[A-Za-z0-9][A-Za-z0-9 _-]{0,40}"|-?[A-Za-z][A-Za-z0-9_-]{0,40}(?: [A-Za-z][A-Za-z0-9_-]{0,40}){0,3})$/
const fontStack = z
  .string()
  .max(200)
  .refine((v) => v.split(/\s*,\s*/).every((item) => FONT_ITEM.test(item)))

const packageFont = z.strictObject({
  family: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9 _-]{0,40}$/),
  weight: z.number().int().min(100).max(900).multipleOf(100),
  style: z.enum(['normal', 'italic']),
  asset: z.string().regex(FONT_ASSET_RE),
  license: z.enum(FONT_LICENSES),
})

export const themePackageSchema = z.strictObject({
  id: z.string().regex(THEME_ID_RE),
  style: z.enum(THEME_STYLES),
  light: z.strictObject({ color: colorSet }),
  dark: z.strictObject({ color: colorSet }).optional(),
  shape: z.strictObject({ web: webShape, mobile: mobileShape }),
  elevation: z.strictObject({
    web: z.strictObject({ card: shadow, raised: shadow }),
    mobile: z.strictObject({
      card: nativeShadow,
      cardSubtle: nativeShadow,
      feature: nativeShadow,
      section: nativeShadow,
      raised: nativeShadow.optional(),
      panel: nativeShadow.optional(),
      sticky: nativeShadow.optional(),
      row: nativeShadow.optional(),
    }),
  }),
  type: z.strictObject({ web: z.strictObject({ body: fontStack }) }),
  fonts: z.array(packageFont).max(4).optional(),
})

export type ThemePackage = z.infer<typeof themePackageSchema>

// ---------------------------------------------------------------------------
// Contrast (WCAG AA), the same rules as the design-tokens package tests.
// ---------------------------------------------------------------------------

interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

const parse = (value: string): Rgba => {
  const m = value.match(/^rgba?\(([^)]+)\)$/)
  if (m) {
    const [r, g, b, a = 1] = m[1].split(',').map((v) => parseFloat(v))
    return { r, g, b, a }
  }
  const n = parseInt(value.slice(1), 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
}
// Composite a (possibly translucent) colour over an opaque backdrop.
const over = (fg: string, backdrop: string) => {
  const f = parse(fg)
  const b = parse(backdrop)
  return {
    r: f.r * f.a + b.r * (1 - f.a),
    g: f.g * f.a + b.g * (1 - f.a),
    b: f.b * f.a + b.b * (1 - f.a),
  }
}
const lum = ({ r, g, b }: { r: number; g: number; b: number }) => {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}
const contrast = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

type ColorSet = z.infer<typeof colorSet>

// Names of the failing pairs ('textBody on bg', 'white on primary', ...);
// empty = passes.
export function contrastFailures(c: ColorSet): string[] {
  const failures: string[] = []
  const surfaces: Record<string, string> = { bg: c.bg }
  for (const key of ['glassFrom', 'glassTo'] as const) if (c[key]) surfaces[key] = c[key]
  for (const text of ['textBody', 'textTitle', 'textMuted'] as const) {
    const fg = parse(c[text])
    for (const [name, backdrop] of Object.entries(surfaces)) {
      if (contrast(fg, parse(backdrop)) < 4.5) failures.push(`${text} on ${name}`)
      if (contrast(fg, over(c.surface, backdrop)) < 4.5) failures.push(`${text} on surface over ${name}`)
    }
  }
  if (contrast(parse('#ffffff'), parse(c.primary)) < 4.5) failures.push('white on primary')
  return failures
}

export function packageContrastFailures(pkg: ThemePackage): string[] {
  return [
    ...contrastFailures(pkg.light.color).map((f) => `light: ${f}`),
    ...(pkg.dark ? contrastFailures(pkg.dark.color).map((f) => `dark: ${f}`) : []),
  ]
}

// ---------------------------------------------------------------------------
// Generators (port of scripts/themes.mjs)
// ---------------------------------------------------------------------------

// The generator needs only these fields; built-in theme JSON (which has no
// `fonts`) satisfies it as is.
export type ThemeTokensSource = Pick<ThemePackage, 'id' | 'style' | 'light' | 'dark' | 'shape' | 'elevation' | 'type'>

const HEADER = 'Generated by packages/design-tokens/scripts/generate.mjs from src/themes'

const hexToRgb = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  return `${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}`
}

const STYLE_VARS: [string, keyof ColorSet][] = [
  ['fam-bevel-light', 'bevelLight'],
  ['fam-bevel-shadow', 'bevelShadow'],
  ['fam-bevel-dark', 'bevelDark'],
  ['fam-glass-from', 'glassFrom'],
  ['fam-glass-to', 'glassTo'],
  ['fam-glass-border', 'glassBorder'],
]

function renderBlock(theme: ThemeTokensSource, c: ColorSet, scheme: 'light' | 'dark'): string {
  const lines: [string, string, boolean?][] = [
    ['fam-bg', c.bg, true],
    ['fam-login-bg', c.loginBgFrom, true],
    ['fam-surface', c.surface, true],
    ['fam-border', c.border, true],
    ['fam-text-muted', c.textMuted, true],
    ['fam-text-body', c.textBody, true],
    ['fam-text-title', c.textTitle, true],
    ['fam-primary', c.primary],
    ['fam-primary-dark', c.primaryDark],
    ['fam-primary-light', c.primaryLight],
    ['fam-primary-tint', c.primaryTint],
    ['fam-primary-rgb', hexToRgb(c.primary)],
    ['fam-grad', `linear-gradient(150deg, ${c.primaryLight}, ${c.primaryDark})`],
  ]
  for (const [name, key] of STYLE_VARS) if (c[key] !== undefined) lines.push([name, c[key] as string])
  if (scheme === 'light') {
    for (const key of ['sm', 'input', 'md', 'lg', 'pill'] as const)
      if (theme.shape.web[key] !== undefined) lines.push([`r-${key}`, `${theme.shape.web[key]}px`])
    lines.push(['shadow-card', theme.elevation.web.card], ['shadow-raised', theme.elevation.web.raised])
    lines.push(['fam-font-body', theme.type.web.body])
  }
  const body = lines.map(([name, value, important]) => `  --${name}: ${value}${important ? ' !important' : ''};`)
  // :root[...] beats index.css's :root by specificity when set on <html>; the
  // bare attribute selector still styles preview elements.
  const attr = scheme === 'dark' ? `[data-theme='${theme.id}'][data-scheme='dark']` : `[data-theme='${theme.id}']`
  const selector = `:root${attr},\n${attr} {`
  return `${selector}\n${body.join('\n')}\n}\n`
}

export function renderThemeCss(theme: ThemeTokensSource): string {
  const blocks = [renderBlock(theme, theme.light.color, 'light')]
  if (theme.dark?.color) blocks.push(renderBlock(theme, theme.dark.color, 'dark'))
  return `/* ${HEADER}/${theme.id}.json. Do not edit. */\n${blocks.join('\n')}`
}

const entries = (obj: object, fn: (entry: [string, never]) => string) =>
  Object.entries(obj)
    .map((e) => fn(e as [string, never]))
    .join('\n')

export function renderThemeTs(theme: ThemeTokensSource): string {
  const e = theme.elevation.mobile
  return `// ${HEADER}/${theme.id}.json. Do not edit.
export const ${theme.id}Tokens = {
  id: '${theme.id}',
  style: '${theme.style}',
  colors: {
${entries(theme.light.color, ([k, v]) => `    ${k}: '${v}',`)}
  },
  dark: ${theme.dark?.color ? `{\n${entries(theme.dark.color, ([k, v]) => `    ${k}: '${v}',`)}\n  }` : 'null'},
  radii: {
${entries(theme.shape.mobile, ([k, v]) => `    ${k}: ${v},`)}
  },
  elevation: {
${entries(
  e,
  ([k, v]: [string, { y: number; opacity: number; radius: number; elevation: number }]) =>
    `    ${k}: { y: ${v.y}, opacity: ${v.opacity}, radius: ${v.radius}, elevation: ${v.elevation} },`
)}
  },
} as const
`
}

// The mobile token object of an installed theme: what renderThemeTs writes,
// as data (GET /api/themes `tokens`).
export function mobileTokens(theme: ThemeTokensSource) {
  return {
    id: theme.id,
    style: theme.style,
    colors: { ...theme.light.color },
    dark: theme.dark?.color ? { ...theme.dark.color } : null,
    radii: { ...theme.shape.mobile },
    elevation: { ...theme.elevation.mobile },
  }
}

// The stylesheet an installed theme is served as: the generated rules plus
// one @font-face per declared font, pointing at the theme's own font route.
export function renderInstalledThemeCss(pkg: ThemePackage, version: string): string {
  const faces = (pkg.fonts ?? []).map(
    (font) =>
      `@font-face {\n  font-family: '${font.family}';\n  font-style: ${font.style};\n  font-weight: ${font.weight};\n  font-display: swap;\n  src: url('/themes/${pkg.id}/${version}/fonts/${font.asset}') format('woff2');\n}\n`
  )
  return renderThemeCss(pkg) + (faces.length ? `\n${faces.join('\n')}` : '')
}
