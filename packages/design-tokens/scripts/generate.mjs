import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { findOrphans, loadThemes, renderThemeCss, renderThemeTs, renderThemeIndex } from './themes.mjs'
import { resolveTokens, renderCss, renderTypeScript } from './transform.mjs'

const source = JSON.parse(readFileSync(new URL('../src/tokens.json', import.meta.url), 'utf8'))
const tokens = resolveTokens(source)
const themes = loadThemes()
const outputs = [
  ['../tokens.css', renderCss(tokens)],
  ['../src/generated.ts', renderTypeScript(tokens)],
  ...themes.flatMap((theme) => [
    [`../themes/${theme.id}.css`, renderThemeCss(theme)],
    [`../../../mobile/src/themes/generated/${theme.id}.ts`, renderThemeTs(theme)],
  ]),
  // Mobile draws catalog themes from tokens the server sends, so the bundled
  // token map exists only while Famlin itself ships a theme besides `famlin`.
  ...(themes.length ? [['../../../mobile/src/themes/generated/index.ts', renderThemeIndex(themes)]] : []),
]
const cssDir = new URL('../themes/', import.meta.url)
const tsDir = new URL('../../../mobile/src/themes/generated/', import.meta.url)
// With no built-in themes there is no themes/ directory at all.
if (themes.length) mkdirSync(cssDir, { recursive: true })
if (themes.length) mkdirSync(tsDir, { recursive: true })
const orphans = findOrphans(
  themes.map((t) => t.id),
  existsSync(cssDir) ? readdirSync(cssDir) : [],
  existsSync(tsDir) ? readdirSync(tsDir) : []
)
const orphanUrls = [
  ...orphans.css.map((f) => [`themes/${f}`, new URL(f, cssDir)]),
  ...orphans.ts.map((f) => [`mobile/src/themes/generated/${f}`, new URL(f, tsDir)]),
]
for (const [label, url] of orphanUrls) {
  if (process.argv.includes('--check')) throw new Error(`Orphaned ${label}: run npm run generate`)
  unlinkSync(url)
}
for (const [path, content] of outputs) {
  const target = new URL(path, import.meta.url)
  if (process.argv.includes('--check')) {
    if (!existsSync(target) || readFileSync(target, 'utf8') !== content)
      throw new Error(`Stale ${path}: run npm run generate`)
  } else writeFileSync(target, content)
}
