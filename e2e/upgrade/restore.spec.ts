import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { forgetSessions } from '../tests/support/sessions'
import { exportFile, loadState, verifyHistory } from './history'

// Phase 3: a FRESH instance of the new image restores the backup the previous
// release made (the "new server, old backup" path of a migration or disaster
// recovery). The encrypted history must come back readable, photos included.
test('a backup from the previous release restores into the new one', async ({ request }) => {
  const state = loadState()
  test.skip(!!state.skipped, state.skipped)
  forgetSessions()

  const status = await request.get('/api/auth/setup-status')
  expect(await status.json(), 'the restore phase needs a fresh database').toMatchObject({ needsSetup: true })
  const restored = await request.post('/api/auth/setup/restore', {
    multipart: {
      archive: { name: 'famlin-export.zip', mimeType: 'application/zip', buffer: readFileSync(exportFile) },
    },
    timeout: 120_000,
  })
  expect(restored.ok(), await restored.text()).toBeTruthy()

  await verifyHistory(request, state)
})
