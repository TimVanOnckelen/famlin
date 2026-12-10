import {
  encryptMessage,
  generateIdentity,
  publicIdentity,
  type ChatConversation,
  type E2eOwnIdentity,
} from '@famlin/api-client'
import { decideSend } from '../sendRule'
import { computeE2eStatus } from '../status'
import { clearE2eCache } from '../cache'
import { decryptChatPayload, decryptErrorKey, dedupeByMid } from '../decrypt'
import { checkPeerAgainstPin, evaluateContactPin, isSafetyCodeVerified } from '../contactPin'
import { chatConversationPreview } from '@/utils/chatConversations'
import { shouldShowBackupReminder } from '../backupReminder'
import { parseSafetyQr, safetyQrPayload } from '../safetyQr'

describe('decideSend', () => {
  const ready = { status: 'ready' as const, peerIdentityCount: 1, encryptionDisabledAt: null }

  it('encrypts only when every condition holds', () => {
    expect(decideSend(ready)).toEqual({ kind: 'encrypt' })
  })

  it('sends plaintext with a reason for each way encryption is unavailable', () => {
    expect(decideSend({ ...ready, status: 'unsupported' })).toEqual({
      kind: 'plaintext',
      reason: 'unsupported',
      confirm: false,
    })
    expect(decideSend({ ...ready, status: 'needsSetup', setupFailed: true })).toEqual({
      kind: 'plaintext',
      reason: 'needsSetup',
      confirm: false,
    })
    expect(decideSend({ ...ready, status: 'needsRestore' })).toEqual({
      kind: 'plaintext',
      reason: 'needsRestore',
      confirm: false,
    })
    expect(decideSend({ ...ready, peerIdentityCount: 0 })).toEqual({
      kind: 'plaintext',
      reason: 'peerNoKey',
      confirm: false,
    })
    expect(decideSend({ ...ready, encryptionDisabledAt: '2026-01-01T00:00:00Z' })).toEqual({
      kind: 'plaintext',
      reason: 'disabled',
      confirm: false,
    })
  })

  it('explains an opt-out before missing keys', () => {
    expect(
      decideSend({ status: 'needsSetup', peerIdentityCount: 0, encryptionDisabledAt: '2026-01-01T00:00:00Z' })
    ).toEqual({ kind: 'plaintext', reason: 'disabled', confirm: false })
  })

  it('waits instead of silently sending plaintext while anything is still loading', () => {
    expect(decideSend({ ...ready, status: 'loading' })).toEqual({ kind: 'wait' })
    // Keys are being created silently: hold the message rather than send it in the clear.
    expect(decideSend({ ...ready, status: 'needsSetup' })).toEqual({ kind: 'wait' })
    expect(decideSend({ ...ready, peerIdentityCount: undefined })).toEqual({ kind: 'wait' })
  })

  it('asks before falling back to plaintext in a conversation that was encrypted before', () => {
    const before = { ...ready, encryptedBefore: true }
    // Every one of these can be the server's doing: an empty identity list,
    // a dropped feature id, a policy flag, a fake opt-out or a fake key version of mine.
    for (const input of [
      { ...before, peerIdentityCount: 0 },
      { ...before, status: 'unsupported' as const },
      { ...before, serverEncryptionDisabled: true },
      { ...before, encryptionDisabledAt: '2026-01-01T00:00:00Z' },
      { ...before, status: 'needsRestore' as const },
    ]) {
      expect(decideSend(input)).toMatchObject({ kind: 'plaintext', confirm: true })
    }
  })

  it("doesn't ask when this device turned encryption off itself, or nothing was ever encrypted", () => {
    const off = { ...ready, encryptionDisabledAt: '2026-01-01T00:00:00Z' }
    expect(decideSend({ ...off, encryptedBefore: true, disabledByMe: true })).toMatchObject({ confirm: false })
    expect(decideSend({ ...ready, peerIdentityCount: 0, encryptedBefore: false })).toMatchObject({ confirm: false })
    // A different fallback than the one this device chose still asks.
    expect(decideSend({ ...ready, peerIdentityCount: 0, encryptedBefore: true, disabledByMe: true })).toMatchObject({
      reason: 'peerNoKey',
      confirm: true,
    })
  })
})

describe('computeE2eStatus', () => {
  const serverIdentity = (version: number): E2eOwnIdentity => ({
    version,
    signPublicKey: 's',
    boxPublicKey: 'b',
    createdAt: '2026-01-01T00:00:00Z',
    recoveryBackup: null,
  })
  const base = { featureSupport: 'supported' as const, identitiesLoading: false, keysLoaded: true }

  it('walks the state machine', () => {
    expect(computeE2eStatus({ ...base, featureSupport: 'unsupported', serverIdentities: [], localKeys: [] })).toBe(
      'unsupported'
    )
    expect(computeE2eStatus({ ...base, keysLoaded: false, serverIdentities: [], localKeys: [] })).toBe('loading')
    expect(computeE2eStatus({ ...base, identitiesLoading: true, serverIdentities: undefined, localKeys: [] })).toBe(
      'loading'
    )
    expect(computeE2eStatus({ ...base, serverIdentities: [], localKeys: [] })).toBe('needsSetup')
    expect(computeE2eStatus({ ...base, serverIdentities: [serverIdentity(1)], localKeys: [] })).toBe('needsRestore')
    // Keys only for an older version: the latest still has to be restored.
    expect(
      computeE2eStatus({
        ...base,
        serverIdentities: [serverIdentity(2), serverIdentity(1)],
        localKeys: [generateIdentity('me', 1)],
      })
    ).toBe('needsRestore')
    expect(
      computeE2eStatus({
        ...base,
        serverIdentities: [serverIdentity(2), serverIdentity(1)],
        localKeys: [generateIdentity('me', 2), generateIdentity('me', 1)],
      })
    ).toBe('ready')
  })
})

describe('decrypting messages', () => {
  const me = generateIdentity('me', 1)
  const ana = generateIdentity('ana', 1)
  const eve = generateIdentity('eve', 1)
  const seal = (content: { mid: string; text?: string }, sender = ana, to = [publicIdentity(me)]) =>
    encryptMessage({ conversationId: 'c1', sender, recipients: to, content })
  const input = (payload: unknown, overrides = {}) => ({
    messageId: 'm1',
    conversationId: 'c1',
    authorId: 'ana',
    payload,
    myKeys: [me],
    senderIdentities: [publicIdentity(ana)],
    ...overrides,
  })

  beforeEach(() => clearE2eCache())

  it('opens a message and caches it for that id, conversation, author and signature', () => {
    const payload = seal({ mid: 'a', text: 'hello' })
    expect(decryptChatPayload(input(payload))).toEqual({ status: 'ok', content: { mid: 'a', text: 'hello' } })
    // The same message again is served from the cache, even with no keys at hand.
    expect(decryptChatPayload(input(payload, { myKeys: [], senderIdentities: undefined })).status).toBe('ok')
  })

  it('never serves cached plaintext for a reused id in another conversation, author or payload', () => {
    const payload = seal({ mid: 'a', text: 'hello' })
    expect(decryptChatPayload(input(payload)).status).toBe('ok')
    const noKeys = { myKeys: [], senderIdentities: [publicIdentity(ana)] }
    // Moved to another conversation: verified (and rejected) again, not taken from the cache.
    expect(decryptChatPayload(input(payload, { ...noKeys, conversationId: 'c2' }))).toEqual({
      status: 'error',
      code: 'bad_signature',
    })
    // Re-attributed to another author.
    expect(decryptChatPayload(input(payload, { ...noKeys, authorId: 'eve' })).status).toBe('error')
    // A different payload under the same id.
    expect(decryptChatPayload(input(seal({ mid: 'b', text: 'other' }), noKeys))).toEqual({
      status: 'error',
      code: 'no_key_for_me',
    })
  })

  it('reports why a message cannot be read, never an empty bubble', () => {
    const payload = seal({ mid: 'a', text: 'hi' })
    expect(decryptChatPayload(input(payload, { myKeys: [] }))).toEqual({ status: 'error', code: 'no_key_for_me' })
    expect(decryptChatPayload(input(payload, { myKeys: [generateIdentity('me', 7)] }))).toEqual({
      status: 'error',
      code: 'no_key_for_me',
    })
    expect(decryptChatPayload(input(payload, { senderIdentities: undefined }))).toEqual({ status: 'pending' })
    expect(decryptChatPayload(input(payload, { senderIdentities: [] }))).toEqual({
      status: 'error',
      code: 'missing_identity',
    })
    expect(decryptChatPayload(input(payload, { authorId: 'eve' }))).toMatchObject({ status: 'error' })
    expect(decryptChatPayload(input({ ...payload, v: 2 }))).toEqual({ status: 'error', code: 'unknown_version' })
    expect(decryptChatPayload(input('garbage'))).toEqual({ status: 'error', code: 'corrupt' })
  })

  it('rejects a message whose signature is not by the claimed author', () => {
    const forged = seal({ mid: 'a', text: 'pay me' }, eve)
    expect(decryptChatPayload(input(forged))).toEqual({ status: 'error', code: 'bad_signature' })
  })

  it('maps every failure to a user-facing text key', () => {
    expect(decryptErrorKey('no_key_for_me')).toBe('e2e.error.noKeyForMe')
    expect(decryptErrorKey('unknown_version')).toBe('e2e.error.unknownVersion')
    expect(decryptErrorKey('bad_signature')).toBe('e2e.error.badSignature')
    expect(decryptErrorKey('corrupt')).toBe('e2e.error.corrupt')
    expect(decryptErrorKey('missing_identity')).toBe('e2e.error.corrupt')
  })

  it('drops later duplicates of the same mid, keeping the oldest', () => {
    // Newest first, like the message list.
    const messages = [
      { id: '3', mid: 'a' },
      { id: '2', mid: 'b' },
      { id: '1', mid: 'a' },
      { id: '0', mid: undefined },
    ]
    expect(
      dedupeByMid(
        messages,
        (m) => m.id,
        (m) => m.mid
      ).map((m) => m.id)
    ).toEqual(['2', '1', '0'])
  })
})

describe('inbox preview of encrypted messages', () => {
  const conversation = (encryption: string): ChatConversation => ({
    id: 'c1',
    kind: 'PRIVATE',
    participants: [],
    lastMessage: {
      id: 'm1',
      authorId: 'ana',
      content: null,
      hasAttachment: false,
      createdAt: '2026-01-01T00:00:00Z',
      encryption,
      encryptedPayload: {},
    },
    unreadCount: 0,
    updatedAt: '2026-01-01T00:00:00Z',
  })

  it('shows the decrypted text, a photo label, or a generic lock line', () => {
    expect(
      chatConversationPreview(conversation('v1'), () => ({ status: 'ok', content: { mid: 'a', text: 'Dinner?' } }))
    ).toEqual({ key: 'chat.previewText', text: 'Dinner?', encrypted: true })
    expect(
      chatConversationPreview(conversation('v1'), () => ({
        status: 'ok',
        content: { mid: 'a', attachment: { url: 'u', key: 'k', nonce: 'n', mime: 'image/jpeg', size: 1 } },
      }))
    ).toEqual({ key: 'chat.previewPhoto', encrypted: true })
    expect(chatConversationPreview(conversation('v1'), () => ({ status: 'error', code: 'no_key_for_me' }))).toEqual({
      key: 'chat.previewEncrypted',
      encrypted: true,
    })
    expect(chatConversationPreview(conversation('v1'))).toEqual({ key: 'chat.previewEncrypted', encrypted: true })
  })

  it('never previews formats it does not know', () => {
    expect(chatConversationPreview(conversation('v9'), () => ({ status: 'pending' }))).toEqual({
      key: 'chat.unsupportedEncryption',
    })
  })
})

describe('contact key pinning', () => {
  const latest = { version: 1, signPublicKey: 'sign-1', boxPublicKey: 'box-1' }

  it('trusts the first identity it sees without a notice', () => {
    expect(evaluateContactPin(undefined, latest)).toEqual({
      pin: { version: 1, signPublicKey: 'sign-1', boxPublicKey: 'box-1', acknowledged: true },
      changed: false,
      write: true,
    })
  })

  it('stays quiet while nothing changed', () => {
    const pin = { version: 1, signPublicKey: 'sign-1', boxPublicKey: 'box-1', acknowledged: true }
    expect(evaluateContactPin(pin, latest)).toEqual({ pin, changed: false, write: false })
  })

  it('flags a new version or a different key until dismissed', () => {
    const pin = { version: 1, signPublicKey: 'sign-1', boxPublicKey: 'box-1', acknowledged: true }
    const next = { version: 2, signPublicKey: 'sign-2', boxPublicKey: 'box-2' }
    const bumped = evaluateContactPin(pin, next)
    expect(bumped).toMatchObject({ changed: true, write: true, pin: { version: 2, acknowledged: false } })
    // Same version, swapped key: the server is lying about an identity.
    expect(evaluateContactPin(pin, { ...latest, signPublicKey: 'other' }).changed).toBe(true)
    // Until the user dismisses it.
    expect(evaluateContactPin(bumped.pin, next).changed).toBe(true)
    expect(evaluateContactPin({ ...bumped.pin, acknowledged: true }, next).changed).toBe(false)
  })

  it('flags a swapped box key even when the signing key is unchanged', () => {
    const pin = { version: 1, signPublicKey: 'sign-1', boxPublicKey: 'box-1', acknowledged: true }
    const swapped = evaluateContactPin(pin, { ...latest, boxPublicKey: 'attacker' })
    expect(swapped).toMatchObject({
      changed: true,
      write: true,
      pin: { boxPublicKey: 'attacker', acknowledged: false },
    })
  })

  it('adopts the box key quietly for a pin saved before it was pinned', () => {
    const legacy = { version: 1, signPublicKey: 'sign-1', acknowledged: true }
    expect(evaluateContactPin(legacy, latest)).toEqual({
      pin: { ...legacy, boxPublicKey: 'box-1' },
      changed: false,
      write: true,
    })
  })

  it('never re-pins an older version, even after the notice is dismissed', () => {
    const pin = { version: 2, signPublicKey: 'sign-2', boxPublicKey: 'box-2', acknowledged: true }
    const rolledBack = evaluateContactPin(pin, latest)
    expect(rolledBack).toEqual({ pin: { ...pin, acknowledged: false }, changed: true, write: false })
    expect(evaluateContactPin({ ...rolledBack.pin, acknowledged: true }, latest).changed).toBe(true)
  })

  it('drops verification when the safety code changes', () => {
    const pin = { version: 1, signPublicKey: 'k', acknowledged: true, verifiedSafetyCode: '11111 22222' }
    expect(isSafetyCodeVerified(pin, '11111 22222')).toBe(true)
    expect(isSafetyCodeVerified(pin, '99999 88888')).toBe(false)
    expect(isSafetyCodeVerified(undefined, '11111 22222')).toBe(false)
  })
})

describe('safety code QR', () => {
  it('round-trips the digits and rejects anything else', () => {
    const code = Array.from({ length: 12 }, (_, i) => String(10000 + i)).join(' ')
    expect(parseSafetyQr(safetyQrPayload(code))).toBe(code.replace(/ /g, ''))
    expect(parseSafetyQr('famlin-e2e-transfer:1:x')).toBeNull()
    expect(parseSafetyQr('famlin-e2e-safety:1:123')).toBeNull()
  })
})

describe('backup reminder', () => {
  const now = 1_000_000_000_000
  const day = 24 * 60 * 60 * 1000

  it('waits for five encrypted messages and a missing backup', () => {
    expect(shouldShowBackupReminder({ meta: { contacts: {}, encryptedSent: 4 }, hasBackup: false, now })).toBe(false)
    expect(shouldShowBackupReminder({ meta: { contacts: {}, encryptedSent: 5 }, hasBackup: false, now })).toBe(true)
    expect(shouldShowBackupReminder({ meta: { contacts: {}, encryptedSent: 50 }, hasBackup: true, now })).toBe(false)
    expect(shouldShowBackupReminder({ meta: { contacts: {} }, hasBackup: false, now })).toBe(false)
  })

  it('stays dismissed for 30 days', () => {
    const meta = (ago: number) => ({ contacts: {}, encryptedSent: 9, backupReminderDismissedAt: now - ago })
    expect(shouldShowBackupReminder({ meta: meta(29 * day), hasBackup: false, now })).toBe(false)
    expect(shouldShowBackupReminder({ meta: meta(30 * day), hasBackup: false, now })).toBe(true)
  })
})

describe('checking the peer key before sealing', () => {
  const pin = { version: 2, signPublicKey: 'sign-2', boxPublicKey: 'box-2', acknowledged: true }
  const pinned = { version: 2, signPublicKey: 'sign-2', boxPublicKey: 'box-2' }

  it('seals to the pinned key, or to anyone on first sight', () => {
    expect(checkPeerAgainstPin(pin, pinned)).toBe('ok')
    expect(checkPeerAgainstPin(undefined, pinned)).toBe('ok')
  })

  it('blocks a key that differs from the pin until the change is acknowledged', () => {
    expect(checkPeerAgainstPin(pin, { ...pinned, boxPublicKey: 'attacker' })).toBe('changed')
    expect(checkPeerAgainstPin(pin, { ...pinned, signPublicKey: 'attacker' })).toBe('changed')
    expect(checkPeerAgainstPin(pin, { version: 3, signPublicKey: 'sign-3', boxPublicKey: 'box-3' })).toBe('changed')
    // The conversation pinned the new key but the notice is still up.
    expect(checkPeerAgainstPin({ ...pin, acknowledged: false }, pinned)).toBe('changed')
    // Dismissed: the new key is the pin now.
    const next = { version: 3, signPublicKey: 'sign-3', boxPublicKey: 'box-3' }
    const acknowledged = { ...evaluateContactPin(pin, next).pin, acknowledged: true }
    expect(checkPeerAgainstPin(acknowledged, next)).toBe('ok')
  })

  it('never seals to an older version, even after the notice is dismissed', () => {
    const older = { version: 1, signPublicKey: 'sign-1', boxPublicKey: 'box-1' }
    expect(checkPeerAgainstPin(pin, older)).toBe('rolledBack')
    const dismissed = { ...evaluateContactPin(pin, older).pin, acknowledged: true }
    expect(checkPeerAgainstPin(dismissed, older)).toBe('rolledBack')
  })

  it('accepts a legacy pin without a box key while the signing key matches', () => {
    const legacy = { version: 2, signPublicKey: 'sign-2', acknowledged: true }
    expect(checkPeerAgainstPin(legacy, pinned)).toBe('ok')
  })
})
