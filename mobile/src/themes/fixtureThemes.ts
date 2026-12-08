// TEST HELPER (imported only from tests; not part of the app bundle).
//
// Famlin bundles no themes besides `famlin`: Social, Classic 95, Glass and
// Glossy '07 are catalog themes the server sends as tokens. Tests that need
// them draw the fixtures in packages/design-tokens/tests/fixtures/themes, in
// exactly the shape GET /api/themes sends (backend `mobileTokens()`).
import { applyThemeTokens, type ThemeScheme } from '@/themes'

/* eslint-disable @typescript-eslint/no-require-imports */
const FIXTURES: Record<string, any> = {
  social: require('../../../packages/design-tokens/tests/fixtures/themes/social.json'),
  classic95: require('../../../packages/design-tokens/tests/fixtures/themes/classic95.json'),
  glass: require('../../../packages/design-tokens/tests/fixtures/themes/glass.json'),
  glossy07: require('../../../packages/design-tokens/tests/fixtures/themes/glossy07.json'),
}

export function fixtureTokens(id: string) {
  const theme = FIXTURES[id]
  return {
    id: theme.id,
    style: theme.style,
    colors: theme.light.color,
    dark: theme.dark?.color ?? null,
    radii: theme.shape.mobile,
    elevation: theme.elevation.mobile,
  }
}

export function applyFixtureTheme(id: string, scheme?: ThemeScheme) {
  applyThemeTokens(id, scheme, fixtureTokens(id))
}
