import assert from 'node:assert/strict'
import { Buffer } from 'node:buffer'
import { URL } from 'node:url'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import ts from 'typescript'

const source = await readFile(new URL('../src/lib/webhooks.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.ESNext },
})
const { deliveryStatusKey, isKnownErrorCode, formatDuration } = await import(
  `data:text/javascript;base64,${Buffer.from(outputText).toString('base64')}`
)

test('a failed attempt that will be retried is reported as retrying', () => {
  assert.equal(deliveryStatusKey({ status: 'failed', willRetry: true }), 'retrying')
  assert.equal(deliveryStatusKey({ status: 'failed', willRetry: false }), 'failed')
  assert.equal(deliveryStatusKey({ status: 'success', willRetry: false }), 'success')
  assert.equal(deliveryStatusKey({ status: 'pending', willRetry: false }), 'pending')
})

test('known error codes are recognised', () => {
  assert.ok(isKnownErrorCode('blocked_address'))
  assert.ok(!isKnownErrorCode('something_new'))
})

test('durations format in ms or seconds', () => {
  assert.equal(formatDuration(null), '—')
  assert.equal(formatDuration(240), '240 ms')
  assert.equal(formatDuration(1500), '1.5 s')
})
