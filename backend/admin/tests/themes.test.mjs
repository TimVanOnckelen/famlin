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
const { localizedText, normalizeChoice, toggleOffered, sameChoice, buildSaveBody, themeErrorKey } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
)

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
