import assert from 'node:assert/strict'
import test from 'node:test'
import { findOrphans, loadThemes, renderThemeCss, renderThemeIndex, renderThemeTs } from '../scripts/themes.mjs'

// Famlin ships no built-in themes besides `famlin`; the themes below are
// fixtures (real catalog-style packages), so the generator and the contrast
// rules stay covered. The backend's runtime port is checked against this same
// generator over these same files (backend/tests/theme-catalogs-parity.test.ts).
const fixtures = loadThemes(new URL('./fixtures/themes/', import.meta.url))

const parse = (value) => {
  const m = value.match(/^rgba?\(([^)]+)\)$/)
  if (m) {
    const [r, g, b, a = '1'] = m[1].split(',').map((v) => parseFloat(v))
    return { r, g, b, a }
  }
  const n = parseInt(value.slice(1), 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, a: 1 }
}
// Composite a (possibly translucent) colour over an opaque hex backdrop.
const over = (fg, backdrop) => {
  const f = parse(fg)
  const b = parse(backdrop)
  return { r: f.r * f.a + b.r * (1 - f.a), g: f.g * f.a + b.g * (1 - f.a), b: f.b * f.a + b.b * (1 - f.a) }
}
const lum = ({ r, g, b }) => {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb
}
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('Famlin bundles no themes of its own', () => {
  assert.deepEqual(loadThemes(), [])
})

test('the fixtures cover every style and both a light-only and a dark theme', () => {
  assert.deepEqual(fixtures.map((t) => t.style).sort(), ['bevel', 'glass', 'glossy', 'social'])
  assert.ok(fixtures.some((t) => t.dark?.color))
})

test('the mobile token module and its index carry the theme id', () => {
  const social = fixtures.find((t) => t.id === 'social')
  assert.match(renderThemeTs(social), /export const socialTokens = \{\n {2}id: 'social',\n {2}style: 'social',/)
  assert.match(renderThemeIndex(fixtures), /import \{ socialTokens \} from '\.\/social'/)
})

test('social CSS scopes by attribute, with !important only on neutrals', () => {
  const social = fixtures.find((t) => t.id === 'social')
  const css = renderThemeCss(social)
  assert.match(css, /^:root\[data-theme='social'\],\n\[data-theme='social'\] \{/m)
  assert.match(css, /--fam-primary-rgb: 26, 111, 232;/)
  const important = [...css.matchAll(/--([\w-]+): [^;]*!important;/g)].map((m) => m[1])
  assert.deepEqual(important, [
    'fam-bg',
    'fam-login-bg',
    'fam-surface',
    'fam-border',
    'fam-text-muted',
    'fam-text-body',
    'fam-text-title',
  ])
})

for (const theme of fixtures) {
  for (const scheme of ['light', 'dark']) {
    const c = theme[scheme]?.color
    if (!c) continue
    test(`${theme.id} (${scheme}): WCAG AA contrast`, () => {
      const backdrops = { bg: parse(c.bg) }
      for (const key of ['glassFrom', 'glassTo']) if (c[key]) backdrops[key] = c[key]
      const surfaces = {
        bg: c.bg,
        ...Object.fromEntries(['glassFrom', 'glassTo'].filter((k) => c[k]).map((k) => [k, c[k]])),
      }
      for (const text of ['textBody', 'textTitle', 'textMuted']) {
        const fg = parse(c[text])
        for (const [name, backdrop] of Object.entries(surfaces)) {
          assert.ok(contrast(fg, parse(backdrop)) >= 4.5, `${text} on ${name}`)
          assert.ok(contrast(fg, over(c.surface, backdrop)) >= 4.5, `${text} on surface over ${name}`)
        }
      }
      assert.ok(contrast(parse('#ffffff'), parse(c.primary)) >= 4.5, 'white on primary')
    })
  }
}

test('classic95 emits bevel vars as style vars, with square radii and no shadows', () => {
  const css = renderThemeCss(fixtures.find((t) => t.id === 'classic95'))
  assert.match(css, /^ {2}--fam-bevel-light: #ffffff;$/m)
  assert.match(css, /^ {2}--fam-bevel-shadow: #808080;$/m)
  assert.match(css, /^ {2}--fam-bevel-dark: #404040;$/m)
  assert.match(css, /^ {2}--r-pill: 0px;$/m)
  assert.match(css, /^ {2}--shadow-card: none;$/m)
  assert.doesNotMatch(css, /bevel[\w-]*: [^;]*!important/)
  assert.doesNotMatch(css, /data-scheme/)
})

test('glass emits a dark block with !important neutrals and glass style vars', () => {
  const glass = fixtures.find((t) => t.id === 'glass')
  const css = renderThemeCss(glass)
  assert.match(
    css,
    /^:root\[data-theme='glass'\]\[data-scheme='dark'\],\n\[data-theme='glass'\]\[data-scheme='dark'\] \{/m
  )
  const [light, dark] = css.split(/^:root\[data-theme='glass'\]\[data-scheme='dark'\]/m)
  assert.match(light, /--fam-glass-from: #dbe7ff;/)
  assert.match(light, /--fam-glass-border: rgba\(255, 255, 255, 0.75\);/)
  assert.match(dark, /--fam-glass-from: #0f172a;/)
  assert.match(dark, /--fam-glass-to: #2e1065;/)
  assert.match(dark, /--fam-bg: #111827 !important;/)
  assert.match(dark, /--fam-surface: rgba\(30, 41, 59, 0.6\) !important;/)
  assert.doesNotMatch(dark, /--fam-primary: [^;]*!important/)
  assert.doesNotMatch(dark, /--fam-glass[\w-]*: [^;]*!important/)
  assert.doesNotMatch(dark, /--r-/)
})

test('findOrphans flags generated files without a theme JSON, never index.ts', () => {
  assert.deepEqual(findOrphans(['social'], ['social.css', 'old.css'], ['social.ts', 'old.ts', 'index.ts']), {
    css: ['old.css'],
    ts: ['old.ts'],
  })
  assert.deepEqual(findOrphans(['social'], ['social.css'], ['social.ts', 'index.ts']), { css: [], ts: [] })
})
