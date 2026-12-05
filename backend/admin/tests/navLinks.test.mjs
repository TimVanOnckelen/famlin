import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/navLinks.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
})
const { moveLink, isWebUrl, linksValid, newLink, sameLinks } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
)

const link = (label) => ({ ...newLink(), label, url: `https://${label}.example` })

test('moving a link swaps it with its neighbour and stops at the ends', () => {
  const links = [link('a'), link('b'), link('c')]
  assert.deepEqual(
    moveLink(links, 0, 1).map((l) => l.label),
    ['b', 'a', 'c']
  )
  assert.equal(moveLink(links, 0, -1), links)
  assert.equal(moveLink(links, 2, 1), links)
})

test('only http and https links are valid', () => {
  assert.equal(isWebUrl('https://mail.gerges.family'), true)
  assert.equal(isWebUrl('http://192.168.1.5:8080'), true)
  assert.equal(isWebUrl('javascript:alert(1)'), false)
  assert.equal(isWebUrl('mail.gerges.family'), false)
  assert.equal(linksValid([link('a')]), true)
  assert.equal(linksValid([{ ...link('a'), label: '  ' }]), false)
  assert.equal(linksValid([newLink()]), false)
})

test('sameLinks compares order too', () => {
  assert.equal(sameLinks([link('a'), link('b')], [link('a'), link('b')]), true)
  assert.equal(sameLinks([link('a'), link('b')], [link('b'), link('a')]), false)
})
