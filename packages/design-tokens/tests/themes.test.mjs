import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { findOrphans, loadThemes, renderThemeCss } from '../scripts/themes.mjs'

const lum = (hex) => {
  const n = parseInt(hex.slice(1), 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const s = v / 255
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

test('social CSS scopes by attribute, with !important only on neutrals', () => {
  const social = loadThemes().find((t) => t.id === 'social')
  const css = renderThemeCss(social)
  assert.equal(css, readFileSync(new URL('../themes/social.css', import.meta.url), 'utf8'))
  assert.match(css, /^:root\[data-theme='social'\],\n\[data-theme='social'\] \{/m)
  assert.match(css, /--fam-primary-rgb: 37, 99, 217;/)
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

for (const theme of loadThemes()) {
  test(`${theme.id}: WCAG AA contrast`, () => {
    const c = theme.light.color
    for (const text of ['textBody', 'textTitle', 'textMuted'])
      for (const bg of ['bg', 'surface']) assert.ok(contrast(c[text], c[bg]) >= 4.5, `${text} on ${bg}`)
    assert.ok(contrast('#ffffff', c.primary) >= 4.5, 'white on primary')
  })
}

test('findOrphans flags generated files without a theme JSON, never index.ts', () => {
  assert.deepEqual(findOrphans(['social'], ['social.css', 'old.css'], ['social.ts', 'old.ts', 'index.ts']), {
    css: ['old.css'],
    ts: ['old.ts'],
  })
  assert.deepEqual(findOrphans(['social'], ['social.css'], ['social.ts', 'index.ts']), { css: [], ts: [] })
})
