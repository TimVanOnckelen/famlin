import { expect, test } from '@playwright/test'
import { writeFileSync } from 'node:fs'
import { forgetSessions, signIn } from '../tests/support/sessions'
import { enableEncryptedDms, exportFile, OWNER, RELATIVE, saveState, seedHistory } from './history'

// Phase 1 of the upgrade test, against the PREVIOUS release on a fresh
// database: set up a family, write an encrypted DM history and take a backup.
// See .github/workflows/ci.yml (`docker` job) for how the phases are chained.
test('the previous release stores an encrypted DM history and a backup', async ({ request }) => {
  forgetSessions()
  const status = await request.get('/api/auth/setup-status')
  expect(await status.json(), 'the seed phase needs a fresh database').toMatchObject({ needsSetup: true })

  // API-only on purpose: the old release's admin UI may look different.
  const setup = await request.post('/api/auth/setup', { data: OWNER })
  expect(setup.ok(), await setup.text()).toBeTruthy()
  const owner = await signIn(request, OWNER.email, OWNER.password)

  const group = await request.post('/api/admin/groups', { headers: owner.headers, data: { name: 'Upgrade Family' } })
  expect(group.ok(), await group.text()).toBeTruthy()
  const { id: groupId } = (await group.json()) as { id: string }
  const registered = await request.post('/api/auth/register', { headers: owner.headers, data: RELATIVE })
  expect(registered.ok(), await registered.text()).toBeTruthy()
  const relative = await signIn(request, RELATIVE.email, RELATIVE.password)
  for (const userId of [owner.userId, relative.userId]) {
    const added = await request.post(`/api/admin/groups/${groupId}/members`, {
      headers: owner.headers,
      data: { userId },
    })
    expect(added.ok(), await added.text()).toBeTruthy()
  }

  if (!(await enableEncryptedDms(request, owner))) {
    // Expected until the first release that ships PR #524: there's no old
    // encrypted data to carry over yet. The verify/restore phases skip too.
    const reason = 'the previous release has no end-to-end encrypted direct messages'
    saveState({ skipped: reason })
    test.skip(true, reason)
    return
  }

  saveState(await seedHistory(request, owner, relative))

  // Format-2 backups carry password hashes, so the restore phase can sign in
  // with the same accounts.
  const backup = await request.get('/api/admin/export', { headers: owner.headers })
  expect(backup.ok(), await backup.text()).toBeTruthy()
  writeFileSync(exportFile, await backup.body())
})
