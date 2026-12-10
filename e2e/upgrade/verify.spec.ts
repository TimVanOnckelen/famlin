import { test } from '@playwright/test'
import { forgetSessions } from '../tests/support/sessions'
import { loadState, verifyHistory } from './history'

// Phase 2: the same database and volumes, now running the NEW image (its
// migrations ran at boot). Every message the previous release stored must
// still decrypt, and the old keys must keep working.
test('after an in-place upgrade the encrypted history still decrypts', async ({ request }) => {
  const state = loadState()
  test.skip(!!state.skipped, state.skipped)
  forgetSessions()
  await verifyHistory(request, state)
})
