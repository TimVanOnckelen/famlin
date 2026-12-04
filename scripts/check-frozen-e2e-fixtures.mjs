#!/usr/bin/env node
// Guards the end-to-end encryption test vectors (issue #506, PR #524).
//
// packages/api-client/src/__tests__/fixtures/e2e-v*.json are frozen output of
// each message/backup/transfer format. They stand in for ciphertext already
// stored on real servers and in users' key backups, so a fixture that is
// edited "to make the test pass again" hides exactly the regression it exists
// to catch: old messages that no longer decrypt.
//
// Rules, checked against a base git revision (the PR's base, or the previous
// commit on a push):
//   1. A fixture that exists at the base may never be modified, renamed or
//      deleted. Adding a new e2e-v<N>.json file is fine.
//   2. Every fixture file must be imported by e2eVectors.test.ts, so a new
//      format version can't land with vectors that nothing checks.
//
// Usage: node scripts/check-frozen-e2e-fixtures.mjs [<base-revision>]
// Without a base revision (or with an all-zero one, as GitHub sends for a
// new branch) only rule 2 is checked.

import { execFileSync } from 'node:child_process'
import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const FIXTURE_DIR = 'packages/api-client/src/__tests__/fixtures'
const VECTORS_TEST = 'packages/api-client/src/__tests__/e2eVectors.test.ts'
const FIXTURE_PATTERN = /^e2e-v\d+\.json$/

const errors = []

function git(...args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' })
}

// Rule 1: nothing that existed at the base changes.
const base = process.argv[2]?.trim()
if (base && !/^0+$/.test(base)) {
  let resolved
  try {
    resolved = git('rev-parse', '--verify', `${base}^{commit}`).trim()
  } catch {
    errors.push(`Base revision ${base} is not available; fetch it first (actions/checkout with fetch-depth: 0).`)
  }
  if (resolved) {
    const atBase = git('ls-tree', '--name-only', `${resolved}`, `${FIXTURE_DIR}/`)
      .split('\n')
      .map((line) => path.posix.basename(line.trim()))
      .filter((name) => FIXTURE_PATTERN.test(name))
    for (const name of atBase) {
      const file = `${FIXTURE_DIR}/${name}`
      let current
      try {
        current = readFileSync(path.join(root, file))
      } catch {
        errors.push(`${file} was deleted or renamed. Frozen fixtures must stay forever.`)
        continue
      }
      const original = execFileSync('git', ['show', `${resolved}:${file}`], { cwd: root })
      if (!original.equals(current)) {
        errors.push(
          `${file} was modified. It stands in for data already stored on real servers: if a change makes it ` +
            'fail to decrypt, that change breaks existing users. Add a new format version (e2e-v<N+1>.json) instead.'
        )
      }
    }
    console.log(`Compared ${atBase.length} frozen fixture(s) with ${resolved.slice(0, 12)}.`)
  }
} else {
  console.log('No base revision given: skipping the unchanged-fixture check.')
}

// Rule 2: every fixture is exercised by the vectors test.
const fixtures = readdirSync(path.join(root, FIXTURE_DIR)).filter((name) => FIXTURE_PATTERN.test(name))
if (fixtures.length === 0) errors.push(`No e2e-v*.json fixtures found in ${FIXTURE_DIR}.`)
const vectorsSource = readFileSync(path.join(root, VECTORS_TEST), 'utf8')
for (const name of fixtures) {
  if (!vectorsSource.includes(`./fixtures/${name}`)) {
    errors.push(`${FIXTURE_DIR}/${name} is not imported by ${VECTORS_TEST}, so nothing checks it still decrypts.`)
  }
}

if (errors.length > 0) {
  for (const error of errors) console.error(`::error::${error}`)
  process.exit(1)
}
console.log(`OK: ${fixtures.join(', ')} unchanged and covered by ${path.posix.basename(VECTORS_TEST)}.`)
