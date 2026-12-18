import fs from 'node:fs'
import path from 'node:path'

// Famlin ships the style sheets (social, bevel, glass, glossy); the themes that
// use them come from catalogs under ids Famlin has never heard of. A sheet
// keyed on a theme id would silently stop drawing a catalog theme.
const dir = path.resolve(__dirname, '../styles')
const sheets = fs.readdirSync(dir).filter((f) => f.endsWith('.css'))

describe('theme style sheets', () => {
  it('finds the four styles', () => {
    expect(sheets.sort()).toEqual(['bevel.css', 'glass.css', 'glossy.css', 'social.css'])
  })

  it.each(sheets)('%s never names a theme id', (file) => {
    const css = fs.readFileSync(path.join(dir, file), 'utf8')
    const named = [...css.matchAll(/\[data-theme\s*=\s*['"]?([^\]'"]+)/g)].map((m) => m[1])
    expect(named).toEqual([])
  })

  it('imports no per-theme stylesheet from the design-tokens package', () => {
    const index = fs.readFileSync(path.resolve(__dirname, '../index.ts'), 'utf8')
    expect(index).not.toMatch(/design-tokens\/themes/)
  })
})
