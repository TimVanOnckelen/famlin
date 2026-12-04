import { expect, type APIRequestContext } from '@playwright/test'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  encryptAttachment,
  generateIdentity,
  generateRecoveryCode,
  openRecoveryBackup,
  publicIdentity,
  sealRecoveryBackup,
  type E2eIdentityKeys,
} from '../tests/support/crypto'
import {
  fetchIdentity,
  fetchOwnIdentities,
  listMessages,
  openConversation,
  publishIdentity,
  readMessage,
  readPhoto,
  sendEncrypted,
  serverInfo,
  setConversationEncryption,
  setDirectMessageSettings,
  type Session,
} from '../tests/support/dm'
import { signIn } from '../tests/support/sessions'

// An encrypted direct-message history written by one Famlin version and
// checked by another (PR #524): the seed phase writes it on the previous
// release, the verify and restore phases read it back on the new build.
// Keys never touch the server, so they travel between phases in a state
// file, the way they'd stay on a phone across a server upgrade.

export const OWNER = { name: 'Upgrade Admin', email: 'admin@upgrade.test', password: 'upgrade-admin-password-1' }
export const RELATIVE = { name: 'Upgrade Member', email: 'member@upgrade.test', password: 'upgrade-member-password-1' }

const stateDir = process.env.FAMLIN_UPGRADE_STATE_DIR ?? path.join(os.tmpdir(), 'famlin-e2e-upgrade')
const stateFile = path.join(stateDir, 'state.json')
export const exportFile = path.join(stateDir, 'export.zip')

export interface ExpectedMessage {
  id: string
  /** Who wrote it, and which of their identity versions signed it. */
  author: 'owner' | 'relative'
  authorKeyVersion: number
  text?: string
  /** sha256 of the photo the message carries, decrypted. */
  photoSha256?: string
  plaintext?: boolean
}

export interface UpgradeState {
  /** Set when the previous release can't take part (e.g. predates E2E DMs). */
  skipped?: string
  seededOnVersion?: string
  conversationId?: string
  recoveryCode?: string
  ownerKeys?: E2eIdentityKeys[]
  relativeKeys?: E2eIdentityKeys[]
  messages?: ExpectedMessage[]
}

export function saveState(state: UpgradeState) {
  mkdirSync(stateDir, { recursive: true })
  writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 })
}

export function loadState(): UpgradeState {
  if (!existsSync(stateFile)) throw new Error(`No upgrade state at ${stateFile}: run the seed project first.`)
  return JSON.parse(readFileSync(stateFile, 'utf8')) as UpgradeState
}

const sha256 = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function photo(seed: string) {
  // Any bytes do: the server must store and return them without looking.
  return Buffer.from(`not really a jpeg, but opaque either way: ${seed} ${'x'.repeat(2048)}`)
}

/** Creates the history on whatever server is running (the previous release). */
export async function seedHistory(
  request: APIRequestContext,
  owner: Session,
  relative: Session
): Promise<UpgradeState> {
  const ownerV1 = generateIdentity(owner.userId, 1)
  const relativeV1 = generateIdentity(relative.userId, 1)
  const recoveryCode = generateRecoveryCode()
  await publishIdentity(request, owner, ownerV1, sealRecoveryBackup(ownerV1, recoveryCode))
  await publishIdentity(request, relative, relativeV1)

  const conversationId = await openConversation(request, owner, relative.userId)
  const messages: ExpectedMessage[] = []

  // 1. Encrypted to the relative's first identity.
  const first = await sendEncrypted(request, {
    from: owner,
    keys: ownerV1,
    conversationId,
    recipient: await fetchIdentity(request, owner, relative.userId),
    text: 'Written before the upgrade 📦',
  })
  messages.push({ id: first.id, author: 'owner', authorKeyVersion: 1, text: 'Written before the upgrade 📦' })

  // 2. The relative resets their keys (a lost phone): later messages use v2,
  //    and the old one must stay readable with the v1 keys they kept.
  const relativeV2 = generateIdentity(relative.userId, 2)
  await publishIdentity(request, relative, relativeV2)

  const bytes = photo('seeded photo')
  const sealed = encryptAttachment(new Uint8Array(bytes))
  const upload = await request.post('/api/uploads/encrypted', {
    headers: owner.headers,
    multipart: { file: { name: 'photo.bin', mimeType: 'application/octet-stream', buffer: Buffer.from(sealed.data) } },
  })
  expect(upload.status(), await upload.text()).toBe(201)
  const { url } = (await upload.json()) as { url: string }
  const second = await sendEncrypted(request, {
    from: owner,
    keys: ownerV1,
    conversationId,
    recipient: await fetchIdentity(request, owner, relative.userId, 2),
    text: 'With a photo, after their key reset',
    photo: { url, key: sealed.key, nonce: sealed.nonce, size: bytes.length },
  })
  messages.push({
    id: second.id,
    author: 'owner',
    authorKeyVersion: 1,
    text: 'With a photo, after their key reset',
    photoSha256: sha256(bytes),
  })

  // 3. A reply the other way.
  const third = await sendEncrypted(request, {
    from: relative,
    keys: relativeV2,
    conversationId,
    recipient: await fetchIdentity(request, relative, owner.userId),
    text: 'Reply from the relative',
  })
  messages.push({ id: third.id, author: 'relative', authorKeyVersion: 2, text: 'Reply from the relative' })

  // 4. Opted out, one plaintext message, then back on.
  await setConversationEncryption(request, relative, conversationId, false)
  const plainRes = await request.post(`/api/chat/conversations/${conversationId}/messages`, {
    headers: relative.headers,
    data: { content: 'Sent while encryption was off' },
  })
  expect(plainRes.ok(), await plainRes.text()).toBeTruthy()
  const plain = (await plainRes.json()) as { id: string }
  messages.push({
    id: plain.id,
    author: 'relative',
    authorKeyVersion: 2,
    text: 'Sent while encryption was off',
    plaintext: true,
  })
  await setConversationEncryption(request, owner, conversationId, true)

  return {
    seededOnVersion: (await serverInfo(request)).version,
    conversationId,
    recoveryCode,
    ownerKeys: [ownerV1],
    relativeKeys: [relativeV1, relativeV2],
    messages,
  }
}

/** Reads the whole history back on the running server, as both phones would. */
export async function verifyHistory(request: APIRequestContext, state: UpgradeState) {
  const owner = await signIn(request, OWNER.email, OWNER.password)
  const relative = await signIn(request, RELATIVE.email, RELATIVE.password)
  const conversationId = state.conversationId!
  const ownerKeys = state.ownerKeys!
  const relativeKeys = state.relativeKeys!

  const info = await serverInfo(request)
  expect(info.directMessages, 'the setting survives').toEqual(
    expect.objectContaining({ enabled: true, encryption: true })
  )
  expect(info.features).toContain('e2eDirectMessages')

  const sessions = { owner, relative }
  for (const [reader, myKeys] of [
    [owner, ownerKeys],
    [relative, relativeKeys],
  ] as const) {
    const stored = await listMessages(request, reader, conversationId)
    for (const expected of state.messages!) {
      const message = stored.find((m) => m.id === expected.id)
      expect(message, `message ${expected.id} is still there`).toBeTruthy()
      expect(message!.authorId).toBe(sessions[expected.author].userId)
      if (expected.plaintext) {
        expect(message!.encryption).toBe('none')
        expect(message!.content).toBe(expected.text)
        continue
      }
      expect(message!.encryption).toBe('v1')
      expect(message!.content).toBeNull()
      const sender = await fetchIdentity(request, reader, message!.authorId, expected.authorKeyVersion)
      const content = readMessage(message!, conversationId, sender, myKeys)
      expect(content.text, `message ${expected.id} decrypts`).toBe(expected.text)
      if (expected.photoSha256) {
        const decrypted = await readPhoto(request, reader, content.attachment!)
        expect(sha256(decrypted), 'the photo decrypts to the same bytes').toBe(expected.photoSha256)
      }
    }
  }

  // The conversation's encryption setting (back on after the opt-out) survives.
  const list = await request.get('/api/chat/conversations', { headers: relative.headers })
  const summary = (
    (await list.json()) as { items: Array<{ id: string; encryptionDisabledAt: string | null }> }
  ).items.find((c) => c.id === conversationId)
  expect(summary?.encryptionDisabledAt).toBeNull()

  // A new phone can still restore the owner's keys from the recovery code.
  const own = await fetchOwnIdentities(request, owner)
  const backup = own.find((identity) => identity.version === ownerKeys[0].version)?.recoveryBackup
  expect(openRecoveryBackup(backup, state.recoveryCode!, publicIdentity(ownerKeys[0]))).toEqual(ownerKeys[0])

  // And the old keys keep working for new messages.
  const fresh = await sendEncrypted(request, {
    from: owner,
    keys: ownerKeys[0],
    conversationId,
    recipient: await fetchIdentity(request, owner, relative.userId),
    text: 'Written after the upgrade',
  })
  const back = (await listMessages(request, relative, conversationId)).find((m) => m.id === fresh.id)!
  const sender = await fetchIdentity(request, relative, owner.userId, ownerKeys[0].version)
  expect(readMessage(back, conversationId, sender, relativeKeys).text).toBe('Written after the upgrade')
}

/** Turns on encrypted DMs; false when this server version doesn't support them. */
export async function enableEncryptedDms(request: APIRequestContext, admin: Session) {
  const res = await setDirectMessageSettings(request, admin, {
    directMessagesEnabled: true,
    directMessagesOnWeb: true,
    e2eDirectMessagesEnabled: true,
  })
  if (!res.ok()) return false
  return ((await serverInfo(request)).features ?? []).includes('e2eDirectMessages')
}
