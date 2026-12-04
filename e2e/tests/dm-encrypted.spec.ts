import { expect, test } from '@playwright/test'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { ADMIN, MEMBER, OUTSIDER } from './support/accounts'
import {
  decryptAttachment,
  generateIdentity,
  generateRecoveryCode,
  openRecoveryBackup,
  sealRecoveryBackup,
  type E2eIdentityKeys,
  type E2ePublicIdentity,
} from './support/crypto'
import {
  fetchIdentity,
  fetchOwnIdentities,
  listMessages,
  openConversation,
  publicIdentity,
  publishIdentity,
  readMessage,
  readPhoto,
  sendEncrypted,
  serverInfo,
  setDirectMessageSettings,
  uploadEncryptedPhoto,
  type Session,
  type StoredMessage,
} from './support/dm'
import { openWebAppAs, signIn } from './support/sessions'
import { readZip } from './support/zip'

// End-to-end encrypted direct messages (PR #524) on the real Docker image,
// after the smoke spec has set up a family with ADMIN and MEMBER in it
// (playwright.config.ts runs this project after that one). Two "phones" are
// simulated with the api-client crypto the mobile app uses: one encrypts, the
// other decrypts what the server hands back. Everything the server stores or
// sends anywhere is then searched for the plaintext.
test.describe.configure({ mode: 'serial' })

// The smoke spec posts the same fixture photo unencrypted, so the encrypted
// one gets a random tail (JPEG decoders ignore bytes after the end marker)
// that exists nowhere else: that tail is what the leak search looks for.
const PHOTO_TAIL = randomBytes(256)
const PHOTO = Buffer.concat([readFileSync(fileURLToPath(new URL('./fixtures/photo.jpg', import.meta.url))), PHOTO_TAIL])
// Unique per run, so a hit can only come from this run's message.
const SECRET_TEXT = `Only the two of us can read this ${Date.now()} 🤫`

let admin: Session
let member: Session
let outsider: Session
let adminKeys: E2eIdentityKeys
let memberKeys: E2eIdentityKeys
let adminIdentity: E2ePublicIdentity
let recoveryCode = ''
let conversationId = ''
let sent: StoredMessage
let photoUrl = ''

/** The decrypted content of the message this spec sent, as `reader` sees it. */
function decryptSent(message: Pick<StoredMessage, 'authorId' | 'encryptedPayload'>, readerKeys: E2eIdentityKeys) {
  return readMessage(message, conversationId, adminIdentity, [readerKeys])
}

/** True when `haystack` contains the message text or the photo's unique bytes. */
function leaksPlaintext(haystack: Buffer) {
  return haystack.includes(Buffer.from(SECRET_TEXT, 'utf8')) || haystack.includes(PHOTO_TAIL)
}

test('the admin turns on direct messages with end-to-end encryption', async ({ request }) => {
  admin = await signIn(request, ADMIN.email, ADMIN.password)
  member = await signIn(request, MEMBER.email, MEMBER.password)
  outsider = await signIn(request, OUTSIDER.email, OUTSIDER.password)

  // Off by default: a fresh server never advertises encryption.
  const before = await serverInfo(request)
  expect(before.directMessages?.encryption).toBe(false)
  expect(before.features ?? []).not.toContain('e2eDirectMessages')

  const res = await setDirectMessageSettings(request, admin, {
    directMessagesEnabled: true,
    directMessagesOnWeb: true,
    e2eDirectMessagesEnabled: true,
  })
  expect(res.ok(), await res.text()).toBeTruthy()

  const after = await serverInfo(request)
  expect(after.directMessages).toEqual({ enabled: true, web: true, encryption: true })
  expect(after.features).toEqual(expect.arrayContaining(['directMessages', 'e2eDirectMessages']))
})

test('two members exchange an encrypted message and photo', async ({ request }) => {
  // What the app does silently on first opening a DM: create and publish keys
  // (the admin also stores a recovery-code backup).
  adminKeys = generateIdentity(admin.userId, 1)
  memberKeys = generateIdentity(member.userId, 1)
  recoveryCode = generateRecoveryCode()
  await publishIdentity(request, admin, adminKeys, sealRecoveryBackup(adminKeys, recoveryCode))
  await publishIdentity(request, member, memberKeys)

  conversationId = await openConversation(request, admin, member.userId)
  // Each side encrypts to the identity the server's key directory serves.
  const memberIdentity = await fetchIdentity(request, admin, member.userId)
  expect(memberIdentity).toEqual(publicIdentity(memberKeys))
  adminIdentity = await fetchIdentity(request, member, admin.userId)
  expect(adminIdentity).toEqual(publicIdentity(adminKeys))

  const photo = await uploadEncryptedPhoto(request, admin, PHOTO)
  photoUrl = photo.url
  sent = await sendEncrypted(request, {
    from: admin,
    keys: adminKeys,
    conversationId,
    recipient: memberIdentity,
    text: SECRET_TEXT,
    photo,
  })

  // The recipient reads it from the server, as does the sender's other device.
  for (const [session, keys] of [
    [member, memberKeys],
    [admin, adminKeys],
  ] as const) {
    const stored = (await listMessages(request, session, conversationId)).find((m) => m.id === sent.id)
    expect(stored?.encryption).toBe('v1')
    expect(stored?.content).toBeNull()
    const content = decryptSent(stored!, keys)
    expect(content.text).toBe(SECRET_TEXT)
    expect(content.attachment?.url).toBe(photoUrl)
    const decrypted = await readPhoto(request, session, content.attachment!)
    expect(decrypted.equals(PHOTO), 'the photo decrypts to the original bytes').toBe(true)
  }

  // A reply from the member goes the other way.
  const reply = await sendEncrypted(request, {
    from: member,
    keys: memberKeys,
    conversationId,
    recipient: adminIdentity,
    text: 'Got it 👍',
  })
  const memberPublic = await fetchIdentity(request, admin, member.userId)
  expect(readMessage(reply, conversationId, memberPublic, [adminKeys]).text).toBe('Got it 👍')
})

test('nobody outside the conversation gets the message or the photo', async ({ request }) => {
  expect(
    (await request.get(`/api/chat/conversations/${conversationId}/messages`, { headers: outsider.headers })).status()
  ).toBe(404)
  expect((await request.get(photoUrl, { headers: outsider.headers })).status()).toBe(404)
  expect((await request.get(photoUrl)).status()).toBe(401)
})

test('the plaintext is nowhere on the server side', async ({ request }) => {
  const surfaces: Array<[string, Buffer]> = []
  const grab = async (label: string, url: string, session: Session) => {
    const res = await request.get(url, { headers: session.headers })
    expect(res.ok(), `${label}: ${res.status()}`).toBeTruthy()
    surfaces.push([label, await res.body()])
  }
  await grab('messages', `/api/chat/conversations/${conversationId}/messages?take=100`, member)
  await grab('conversation list', '/api/chat/conversations', member)
  await grab('notifications', '/api/notifications', member)
  await grab('stored photo blob', photoUrl, member)
  await grab('member export', '/api/auth/me/export', member)
  await grab('admin backup (with media)', '/api/admin/export', admin)

  for (const [label, body] of surfaces) {
    expect(leaksPlaintext(body), `${label} contains the plaintext`).toBe(false)
  }
})

test('the exports keep the message decryptable', async ({ request }) => {
  const exports: Array<[string, string, Session, E2eIdentityKeys]> = [
    ['admin backup', '/api/admin/export', admin, memberKeys],
    ['member export', '/api/auth/me/export', member, memberKeys],
  ]
  for (const [label, url, session, readerKeys] of exports) {
    const res = await request.get(url, { headers: session.headers })
    expect(res.ok(), `${label}: ${res.status()}`).toBeTruthy()
    const files = readZip(await res.body())
    const messages = JSON.parse(files.get('data/chat-messages.json')!.toString('utf8')) as StoredMessage[]
    const archived = messages.find((m) => m.id === sent.id)
    expect(archived, `${label} has the message`).toBeTruthy()
    expect(decryptSent(archived!, readerKeys).text, `${label} message still decrypts`).toBe(SECRET_TEXT)
  }

  // The backup carries the encrypted blob itself, so a restore brings the photo back.
  const backup = readZip(await (await request.get('/api/admin/export', { headers: admin.headers })).body())
  const blobName = photoUrl.split('/').pop()!
  const blob = [...backup.entries()].find(([name]) => name.endsWith(blobName))
  expect(blob, `the backup contains ${blobName}`).toBeTruthy()
  const content = decryptSent(sent, memberKeys)
  const photo = decryptAttachment(new Uint8Array(blob![1]), content.attachment!.key, content.attachment!.nonce)
  expect(Buffer.from(photo).equals(PHOTO)).toBe(true)
})

test('a new phone restores the keys from the recovery code', async ({ request }) => {
  const own = await fetchOwnIdentities(request, admin)
  const backup = own.find((identity) => identity.version === adminKeys.version)?.recoveryBackup
  expect(backup, 'the recovery backup is stored').toBeTruthy()
  expect(openRecoveryBackup(backup, recoveryCode, publicIdentity(adminKeys))).toEqual(adminKeys)
  // Other members never get it.
  const asMember = await request.get(`/api/e2e/identity/${admin.userId}`, { headers: member.headers })
  expect(await asMember.text()).not.toContain('recoveryBackup')
})

test('the web app shows a lock, never the message', async ({ page }) => {
  await openWebAppAs(page, member, `/chat?conversation=${conversationId}`)
  await expect(page.getByText('Encrypted message — open this conversation in the Famlin app').first()).toBeVisible()
  await expect(page.getByText('Messages sent from the web are not end-to-end encrypted').first()).toBeVisible()
  expect(await page.content()).not.toContain(SECRET_TEXT)
})

test('switching direct messages off hides them without deleting them', async ({ request }) => {
  const off = await setDirectMessageSettings(request, admin, { directMessagesEnabled: false })
  expect(off.ok(), await off.text()).toBeTruthy()
  const blocked = await request.get(`/api/chat/conversations/${conversationId}/messages`, { headers: member.headers })
  expect(blocked.status()).toBe(403)
  expect((await serverInfo(request)).features ?? []).not.toContain('e2eDirectMessages')

  const on = await setDirectMessageSettings(request, admin, { directMessagesEnabled: true })
  expect(on.ok(), await on.text()).toBeTruthy()
  const stored = (await listMessages(request, member, conversationId)).find((m) => m.id === sent.id)
  expect(decryptSent(stored!, memberKeys).text).toBe(SECRET_TEXT)
})
