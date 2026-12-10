import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import {
  mobileTokens,
  packageContrastFailures,
  parse,
  renderInstalledThemeCss,
  renderThemeCss,
  renderThemeTs,
  themePackageSchema,
} from '../src/services/themeCatalogs/tokens.js'
import type { PackageJson } from './themeCatalogFixtures.js'

// ONE behaviour, two implementations: the backend generator is a port of
// packages/design-tokens/scripts/themes.mjs (the production image has no
// access to the package). Famlin bundles no themes besides `famlin`, so the
// fixtures in packages/design-tokens/tests/fixtures/themes (one per style) stand
// in for catalog themes: the generator script is imported here and its output
// computed, never compared with committed files.

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const themesSrc = path.join(root, 'packages/design-tokens/tests/fixtures/themes')
const files = fs.readdirSync(themesSrc).filter((f) => f.endsWith('.json'))
// @ts-expect-error plain .mjs without type declarations (test-only import)
const generator = (await import('../../packages/design-tokens/scripts/themes.mjs')) as {
  renderThemeCss: (theme: unknown) => string
  renderThemeTs: (theme: unknown) => string
}

describe('theme generator parity with packages/design-tokens', () => {
  it('finds the fixture themes', () => {
    expect(files.length).toBeGreaterThanOrEqual(4)
  })

  for (const file of files) {
    const theme = JSON.parse(fs.readFileSync(path.join(themesSrc, file), 'utf8'))

    describe(theme.id, () => {
      it('renders the CSS the design-tokens generator renders', () => {
        expect(renderThemeCss(theme)).toBe(generator.renderThemeCss(theme))
      })

      it('renders the mobile tokens the design-tokens generator renders', () => {
        expect(renderThemeTs(theme)).toBe(generator.renderThemeTs(theme))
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
    ['an rgb channel above 255', (t: PackageJson) => (t.light.color.surface = 'rgb(999, 999, 999)')],
    ['an alpha above 1', (t: PackageJson) => (t.light.color.border = 'rgba(0, 0, 0, 2)')],
    ['a translucent colour where hex is required', (t: PackageJson) => (t.light.color.textBody = 'rgba(0, 0, 0, 0.9)')],
    ['a translucent primary', (t: PackageJson) => (t.light.color.primary = 'rgb(10, 20, 30)')],
    ['a var() shadow', (t: PackageJson) => (t.elevation.web.card = '0 0 1px var(--x)')],
    ['a shadow with a url() colour', (t: PackageJson) => (t.elevation.web.raised = '0 0 1px url(x) #000000')],
    ['a shadow without px units', (t: PackageJson) => (t.elevation.web.card = '1px 2 3px #000000')],
    ['a shadow with an out-of-range colour', (t: PackageJson) => (t.elevation.web.card = '0 0 4px rgb(999,0,0)')],
    ['a font stack with var()', (t: PackageJson) => (t.type.web.body = 'var(--x), serif')],
    ['a font stack with calc()', (t: PackageJson) => (t.type.web.body = 'calc(1px), serif')],
    ['a font stack over 300 characters', (t: PackageJson) => (t.type.web.body = `${'a'.repeat(301)}`)],
    ['a fractional radius', (t: PackageJson) => (t.shape.web.sm = 4.5)],
    ['a radius above 64', (t: PackageJson) => (t.shape.mobile.card = 65)],
    ['a native shadow elevation above 24', (t: PackageJson) => (t.elevation.mobile.card.elevation = 25)],
    [
      'a font family with a quote',
      (t: PackageJson) =>
        (t.fonts = [{ family: "X'", weight: 400, style: 'normal', asset: 'x.woff2', license: 'MIT' }]),
    ],
    [
      'a font weight above 900',
      (t: PackageJson) =>
        (t.fonts = [{ family: 'X', weight: 1000, style: 'normal', asset: 'x.woff2', license: 'MIT' }]),
    ],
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

  it.each([
    ['rgba on a non-text colour', (t: PackageJson) => (t.light.color.primaryDark = 'rgba(10, 20, 30, 0.5)')],
    ['alpha 1.0', (t: PackageJson) => (t.light.color.border = 'rgba(0, 0, 0, 1.0)')],
    ['alpha .5', (t: PackageJson) => (t.light.color.border = 'rgba(0, 0, 0, .5)')],
    ['rgb() on a feed gap', (t: PackageJson) => (t.light.color.feedGap = 'rgb(240, 240, 240)')],
    [
      'layered, inset and none shadows',
      (t: PackageJson) => {
        t.elevation.web.card = '0 1px 2px rgba(0, 0, 0, 0.2), inset 0px -1px 0 #ffffff'
        t.elevation.web.raised = 'none'
      },
    ],
    ['a quoted font stack', (t: PackageJson) => (t.type.web.body = "'Open Sans', system-ui, sans-serif")],
    ['a bare-word font stack', (t: PackageJson) => (t.type.web.body = '-apple-system, Arial, sans-serif')],
  ])('accepts %s', (_name, mutate) => {
    const theme = clone()
    mutate(theme)
    const parsed = themePackageSchema.safeParse(theme)
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
  })

  it('clamps out-of-range channels in the contrast maths like the reference', () => {
    expect(parse('rgb(999, -5, 300)')).toEqual({ r: 255, g: 0, b: 255, a: 1 })
    expect(parse('rgba(1, 2, 3, 7)').a).toBe(1)
  })

  it('flags low contrast', () => {
    const theme = clone()
    theme.light.color.textMuted = '#cccccc'
    const parsed = themePackageSchema.parse(theme)
    expect(packageContrastFailures(parsed)).toContain('light: textMuted on bg')
  })
})

describe('package layout', () => {
  const base = JSON.parse(fs.readFileSync(path.join(themesSrc, files[0]), 'utf8'))
  const ok = (layout: unknown) => themePackageSchema.safeParse({ ...base, layout }).success

  it('accepts a partial, valid layout and none at all', () => {
    expect(themePackageSchema.safeParse(base).success).toBe(true)
    expect(ok({})).toBe(true)
    expect(ok({ webNav: 'topbar', mobileTabBar: 'floating', webShortcutsColumn: true, webComposerCard: false })).toBe(
      true
    )
  })

  it('rejects unknown keys and values', () => {
    expect(ok({ webNav: 'left' })).toBe(false)
    expect(ok({ mobileTabBar: 'side' })).toBe(false)
    expect(ok({ webShortcutsColumn: 'yes' })).toBe(false)
    expect(ok({ nope: true })).toBe(false)
  })
})
