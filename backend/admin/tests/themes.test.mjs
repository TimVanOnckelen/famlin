import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/themes.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
})
const {
  localizedText,
  normalizeChoice,
  toggleOffered,
  sameChoice,
  buildSaveBody,
  themeErrorKey,
  catalogErrorKey,
  parseCatalogRepo,
  compareVersions,
  catalogThemeAction,
  catalogUpdateVersion,
  catalogStatus,
  tokenPatch,
  hasOfficialCatalog,
  OFFICIAL_THEME_CATALOG,
  themeMatches,
  filterAvailableThemes,
  setOfferedMany,
  filterCatalogThemes,
  catalogCounts,
} = await import(`data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`)

test('localized text prefers the exact tag, then the primary subtag, then en', () => {
  const map = { en: 'Social', nl: 'Sociaal', 'pt-PT': 'Social PT' }
  assert.equal(localizedText(map, 'nl', 'x'), 'Sociaal')
  assert.equal(localizedText(map, 'nl-BE', 'x'), 'Sociaal')
  assert.equal(localizedText(map, 'pt-PT', 'x'), 'Social PT')
  assert.equal(localizedText(map, 'zh', 'x'), 'Social')
  assert.equal(localizedText(undefined, 'en', 'fallback'), 'fallback')
})

test('famlin is always offered', () => {
  assert.deepEqual(normalizeChoice({ offered: ['social'], default: 'social' }).offered, ['famlin', 'social'])
  assert.equal(toggleOffered({ offered: ['famlin'], default: 'famlin' }, 'famlin', false).offered[0], 'famlin')
})

test('unticking the default theme resets the default to famlin', () => {
  const choice = { offered: ['famlin', 'social'], default: 'social' }
  assert.deepEqual(toggleOffered(choice, 'social', false), { offered: ['famlin'], default: 'famlin' })
  assert.deepEqual(toggleOffered({ ...choice, default: 'famlin' }, 'social', false), {
    offered: ['famlin'],
    default: 'famlin',
  })
})

test('ticking a theme offers it without touching the default', () => {
  const next = toggleOffered({ offered: ['famlin'], default: 'famlin' }, 'social', true)
  assert.deepEqual(next, { offered: ['famlin', 'social'], default: 'famlin' })
})

test('dirty comparison ignores order', () => {
  assert.ok(sameChoice({ offered: ['a', 'b'], default: 'a' }, { offered: ['b', 'a'], default: 'a' }))
  assert.ok(!sameChoice({ offered: ['a'], default: 'a' }, { offered: ['a'], default: 'b' }))
})

test('save body lists offered themes in registry order with the default', () => {
  const body = buildSaveBody({ offered: ['social', 'famlin'], default: 'social' }, ['famlin', 'social', 'other'])
  assert.deepEqual(body, { offered: ['famlin', 'social'], default: 'social' })
})

test('only known error codes map to a translation', () => {
  assert.equal(themeErrorKey('themeNotOffered'), 'themeNotOffered')
  assert.equal(themeErrorKey('unknownTheme'), 'unknownTheme')
  assert.equal(themeErrorKey('other'), null)
  assert.equal(themeErrorKey(undefined), null)
})

test('catalog error codes map to a translation key', () => {
  for (const code of ['catalogNotFound', 'catalogUnauthorized', 'catalogInvalid', 'catalogNetwork'])
    assert.equal(catalogErrorKey(code), code)
  assert.equal(catalogErrorKey('boom'), null)
  assert.equal(catalogErrorKey(null), null)
})

test('a catalog repository is owner/repo or a github.com URL', () => {
  assert.deepEqual(parseCatalogRepo('acme/famlin-themes'), { owner: 'acme', repo: 'famlin-themes' })
  assert.deepEqual(parseCatalogRepo(' https://github.com/acme/famlin-themes.git '), {
    owner: 'acme',
    repo: 'famlin-themes',
  })
  assert.deepEqual(parseCatalogRepo('https://github.com/acme/famlin-themes/'), { owner: 'acme', repo: 'famlin-themes' })
  for (const bad of ['', 'acme', 'acme/a/b', '-acme/x', 'acme/..', 'https://evil.example/acme/x', 'acme/sp ace'])
    assert.equal(parseCatalogRepo(bad), null, bad)
})

test('versions compare numerically', () => {
  assert.equal(compareVersions('1.2.0', '1.10.0'), -1)
  assert.equal(compareVersions('v2.0', '2.0.0'), 0)
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1)
})

test('a catalog theme offers install, update or nothing', () => {
  assert.equal(catalogThemeAction({ version: '1.0.0', installedVersion: null }), 'install')
  assert.equal(catalogThemeAction({ version: '1.1.0', installedVersion: '1.0.0' }), 'update')
  assert.equal(catalogThemeAction({ version: '1.1.0', installedVersion: '1.1.0' }), 'installed')
  assert.equal(catalogThemeAction({ version: '1.1.0', installedVersion: '1.1.0', availableVersion: '1.2.0' }), 'update')
  assert.equal(catalogUpdateVersion({ version: '1.1.0', availableVersion: '1.2.0' }), '1.2.0')
  assert.equal(catalogUpdateVersion({ version: '1.1.0', availableVersion: null }), '1.1.0')
})

test('catalog status reflects the last check', () => {
  assert.equal(catalogStatus({ lastError: 'catalogNetwork', lastCheckedAt: '2026-01-01' }), 'error')
  assert.equal(catalogStatus({ lastError: null, lastCheckedAt: '2026-01-01' }), 'ok')
  assert.equal(catalogStatus({ lastError: null, lastCheckedAt: null }), 'pending')
})

test('the token is write-only: blank keeps it, null removes it', () => {
  assert.deepEqual(tokenPatch('  github_pat_x '), { token: 'github_pat_x' })
  assert.deepEqual(tokenPatch('   '), {})
  assert.deepEqual(tokenPatch(null), { token: null })
})

test('screenshot helpers build the admin route and wrap the gallery', async () => {
  const { themeScreenshotPath, stepScreenshot } = await import(
    `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
  )
  assert.equal(themeScreenshotPath('c1', 'sunset', 2), '/api/admin/theme-catalogs/c1/themes/sunset/screenshots/2')
  assert.equal(stepScreenshot(2, 3, 1), 0)
  assert.equal(stepScreenshot(0, 3, -1), 2)
  assert.equal(stepScreenshot(0, 0, 1), 0)
})

test('the official catalog is defined once and recognised case-insensitively', () => {
  assert.deepEqual({ ...OFFICIAL_THEME_CATALOG }, { owner: 'TimVanOnckelen', repo: 'famlin-themes' })
  assert.equal(hasOfficialCatalog([]), false)
  assert.equal(hasOfficialCatalog([{ owner: 'acme', repo: 'themes' }]), false)
  assert.equal(
    hasOfficialCatalog([
      { owner: 'acme', repo: 'themes' },
      { owner: 'timvanonckelen', repo: 'Famlin-Themes' },
    ]),
    true
  )
})

const t = (id, extra = {}) => ({
  id,
  name: { en: id[0].toUpperCase() + id.slice(1), nl: `${id}-nl` },
  description: { en: `The ${id} look` },
  tags: [],
  ...extra,
})

test('theme search matches every word in id, any-language name, description, tags and author', () => {
  const sunset = t('sunset', { tags: ['colourful'], author: { name: 'Jane Doe' } })
  assert.equal(themeMatches(sunset, ''), true)
  assert.equal(themeMatches(sunset, '  SUN  '), true)
  assert.equal(themeMatches(sunset, 'sunset-nl'), true)
  assert.equal(themeMatches(sunset, 'colourful jane'), true)
  assert.equal(themeMatches(sunset, 'look'), true)
  assert.equal(themeMatches(sunset, 'sunset glass'), false)
})

test('available themes filter by offered state and source', () => {
  const themes = [
    t('famlin', { source: 'builtin' }),
    t('sunset', { source: 'catalog' }),
    t('glass', { source: 'catalog' }),
  ]
  const choice = { offered: ['famlin', 'sunset'], default: 'famlin' }
  const ids = (filter, query = '') => filterAvailableThemes(themes, choice, query, filter).map((x) => x.id)
  assert.deepEqual(ids('all'), ['famlin', 'sunset', 'glass'])
  assert.deepEqual(ids('offered'), ['famlin', 'sunset'])
  assert.deepEqual(ids('notOffered'), ['glass'])
  assert.deepEqual(ids('community'), ['sunset', 'glass'])
  assert.deepEqual(ids('builtin'), ['famlin'])
  assert.deepEqual(ids('community', 'gla'), ['glass'])
  // famlin counts as offered even when the list leaves it out.
  assert.deepEqual(
    filterAvailableThemes(themes, { offered: [], default: 'famlin' }, '', 'offered').map((x) => x.id),
    ['famlin']
  )
})

test('offering several themes at once keeps famlin and fixes the default', () => {
  const choice = { offered: ['famlin', 'sunset'], default: 'sunset' }
  assert.deepEqual(setOfferedMany(choice, ['glass', 'social'], true).offered, ['famlin', 'sunset', 'glass', 'social'])
  const none = setOfferedMany(choice, ['famlin', 'sunset'], false)
  assert.deepEqual(none, { offered: ['famlin'], default: 'famlin' })
})

test('catalog themes filter by install state, and the header counts them', () => {
  const themes = [
    t('sunset', { version: '1.0.0', installedVersion: null }),
    t('glass', { version: '1.1.0', installedVersion: '1.0.0' }),
    t('social', { version: '1.0.0', installedVersion: '1.0.0' }),
    t('dune', { version: '1.0.0', installedVersion: '1.0.0', availableVersion: '2.0.0' }),
  ]
  const ids = (filter, query = '') => filterCatalogThemes(themes, query, filter).map((x) => x.id)
  assert.deepEqual(ids('all'), ['sunset', 'glass', 'social', 'dune'])
  assert.deepEqual(ids('installed'), ['glass', 'social', 'dune'])
  assert.deepEqual(ids('updates'), ['glass', 'dune'])
  assert.deepEqual(ids('notInstalled'), ['sunset'])
  assert.deepEqual(ids('installed', 'soc'), ['social'])
  assert.deepEqual(catalogCounts(themes), { total: 4, installed: 3, updates: 2 })
})
