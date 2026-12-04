import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { loadThemes, renderThemeCss, renderThemeTs, renderThemeIndex } from './themes.mjs'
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
  ['../../../mobile/src/themes/generated/index.ts', renderThemeIndex(themes)],
]
mkdirSync(new URL('../themes/', import.meta.url), { recursive: true })
mkdirSync(new URL('../../../mobile/src/themes/generated/', import.meta.url), { recursive: true })
for (const [path, content] of outputs) {
  const target = new URL(path, import.meta.url)
  if (process.argv.includes('--check')) {
    if (!existsSync(target) || readFileSync(target, 'utf8') !== content)
      throw new Error(`Stale ${path}: run npm run generate`)
  } else writeFileSync(target, content)
}
