import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  mobileTokens,
  packageContrastFailures,
  renderInstalledThemeCss,
  renderThemeCss,
  renderThemeTs,
  themePackageSchema,
} from '../src/services/themeCatalogs/tokens.js'
import type { PackageJson } from './themeCatalogFixtures.js'

// ONE behaviour, two implementations: the backend generator is a port of
// packages/design-tokens/scripts/themes.mjs (the production image has no
// access to the package). Every built-in theme must come out byte-identical
// to what that script committed, and must pass the schema and contrast rules
// an installed theme is held to.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const themesSrc = path.join(root, 'packages/design-tokens/src/themes')
const files = fs.readdirSync(themesSrc).filter((f) => f.endsWith('.json'))

describe('theme generator parity with packages/design-tokens', () => {
  it('finds the built-in themes', () => {
    expect(files.length).toBeGreaterThanOrEqual(4)
  })

  for (const file of files) {
    const theme = JSON.parse(fs.readFileSync(path.join(themesSrc, file), 'utf8'))

    describe(theme.id, () => {
      it('renders the committed CSS', () => {
        const committed = fs.readFileSync(path.join(root, 'packages/design-tokens/themes', `${theme.id}.css`), 'utf8')
        expect(renderThemeCss(theme)).toBe(committed)
      })

      it('renders the committed mobile tokens', () => {
        const committed = fs.readFileSync(path.join(root, 'mobile/src/themes/generated', `${theme.id}.ts`), 'utf8')
        expect(renderThemeTs(theme)).toBe(committed)
      })

      it('mobileTokens() is the data of that file', () => {
        const tokens = mobileTokens(theme)
        expect(tokens.id).toBe(theme.id)
        expect(tokens.colors).toEqual(theme.light.color)
        expect(tokens.dark).toEqual(theme.dark?.color ?? null)
        expect(tokens.radii).toEqual(theme.shape.mobile)
        expect(tokens.elevation).toEqual(theme.elevation.mobile)
      })

      it('passes the package schema and the contrast rules', () => {
        const parsed = themePackageSchema.safeParse(theme)
        expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
        expect(packageContrastFailures(parsed.data!)).toEqual([])
        // The schema doesn't change what the generator writes.
        expect(renderThemeCss(parsed.data!)).toBe(renderThemeCss(theme))
      })
    })
  }

  it('appends one @font-face per font after the generated rules', () => {
    const social = JSON.parse(fs.readFileSync(path.join(themesSrc, 'social.json'), 'utf8'))
    const css = renderInstalledThemeCss(
      {
        ...social,
        fonts: [{ family: 'Sun Set', weight: 400, style: 'normal', asset: 'Sun.woff2', license: 'OFL-1.1' }],
      },
      '1.2.0'
    )
    expect(css.startsWith(renderThemeCss(social))).toBe(true)
    expect(css).toContain("font-family: 'Sun Set';")
    expect(css).toContain("src: url('/themes/social/1.2.0/fonts/Sun.woff2') format('woff2');")
  })
})

describe('theme package schema', () => {
  const social = JSON.parse(fs.readFileSync(path.join(themesSrc, 'social.json'), 'utf8'))
  const clone = () => structuredClone(social)

  it.each([
    ['an unknown top-level key', (t: PackageJson) => (t.css = 'body{}')],
    ['an unknown colour key', (t: PackageJson) => (t.light.color.evil = '#000000')],
    ['a colour that breaks out of its declaration', (t: PackageJson) => (t.light.color.surface = 'red; } body { x: y')],
    ['a url() shadow', (t: PackageJson) => (t.elevation.web.card = '0 1px 2px url(https://x.test/a)')],
    ['a font stack with a quote break-out', (t: PackageJson) => (t.type.web.body = "Arial'; } x {")],
    ['a font stack with url()', (t: PackageJson) => (t.type.web.body = 'url(x)')],
    ['an id with a path', (t: PackageJson) => (t.id = '../etc')],
    ['an unknown style', (t: PackageJson) => (t.style = 'wild')],
    [
      'a font with a path asset',
      (t: PackageJson) =>
        (t.fonts = [{ family: 'X', weight: 400, style: 'normal', asset: '../x.woff2', license: 'OFL-1.1' }]),
    ],
    [
      'a font with an unlisted licence',
      (t: PackageJson) =>
        (t.fonts = [{ family: 'X', weight: 400, style: 'normal', asset: 'x.woff2', license: 'Proprietary' }]),
    ],
    [
      'more than four fonts',
      (t: PackageJson) =>
        (t.fonts = Array.from({ length: 5 }, (_, i) => ({
          family: 'X',
          weight: 400,
          style: 'normal',
          asset: `x${i}.woff2`,
          license: 'MIT',
        }))),
    ],
  ])('rejects %s', (_name, mutate) => {
    const theme = clone()
    mutate(theme)
    expect(themePackageSchema.safeParse(theme).success).toBe(false)
  })

  it('flags low contrast', () => {
    const theme = clone()
    theme.light.color.textMuted = '#cccccc'
    const parsed = themePackageSchema.parse(theme)
    expect(packageContrastFailures(parsed)).toContain('light: textMuted on bg')
  })
})
