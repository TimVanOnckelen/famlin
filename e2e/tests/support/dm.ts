import { expect, type APIRequestContext } from '@playwright/test'
import {
  decryptAttachment,
  decryptMessage,
  encryptAttachment,
  encryptMessage,
  newMessageId,
  publicIdentity,
  type E2eIdentityKeys,
  type E2ePublicIdentity,
  type E2eRecoveryBackupV1,
} from './crypto'
import type { Session } from './sessions'

export type { Session } from './sessions'

// API-level helpers for encrypted direct messages (PR #524). The web app
// can't hold keys, so these tests play the part of two phones: they encrypt
// and decrypt with the same api-client code the mobile app runs, and talk to
// the server only through its public HTTP API.

export interface ServerInfo {
  version: string
  features?: string[]
  directMessages?: { enabled: boolean; web: boolean; encryption: boolean }
}

export async function serverInfo(request: APIRequestContext): Promise<ServerInfo> {
  const res = await request.get('/api/auth/server-info')
  expect(res.ok(), await res.text()).toBeTruthy()
  return (await res.json()) as ServerInfo
}

/** The admin settings of PR #524. Unknown keys are rejected by older servers. */
export async function setDirectMessageSettings(
  request: APIRequestContext,
  admin: Session,
  settings: Partial<{ directMessagesEnabled: boolean; directMessagesOnWeb: boolean; e2eDirectMessagesEnabled: boolean }>
) {
  return request.patch('/api/admin/settings', { headers: admin.headers, data: settings })
}

export async function publishIdentity(
  request: APIRequestContext,
  session: Session,
  keys: E2eIdentityKeys,
  recoveryBackup?: E2eRecoveryBackupV1
) {
  const res = await request.post('/api/e2e/identity', {
    headers: session.headers,
    data: {
      version: keys.version,
      signPublicKey: keys.signPublicKey,
      boxPublicKey: keys.boxPublicKey,
      ...(recoveryBackup ? { recoveryBackup } : {}),
    },
  })
  expect(res.status(), await res.text()).toBe(201)
}

/** A user's published identity for one version, as the server's key directory serves it. */
export async function fetchIdentity(
  request: APIRequestContext,
  viewer: Session,
  userId: string,
  version?: number
): Promise<E2ePublicIdentity> {
  const res = await request.get(`/api/e2e/identity/${userId}`, { headers: viewer.headers })
  expect(res.ok(), await res.text()).toBeTruthy()
  const { identities } = (await res.json()) as {
    identities: Array<{ version: number; signPublicKey: string; boxPublicKey: string }>
  }
  const identity = version === undefined ? identities[0] : identities.find((i) => i.version === version)
  expect(identity, `identity v${version ?? 'latest'} of ${userId}`).toBeTruthy()
  return {
    userId,
    version: identity!.version,
    signPublicKey: identity!.signPublicKey,
    boxPublicKey: identity!.boxPublicKey,
  }
}

/** The caller's own identities, including the recovery backup only they can fetch. */
export async function fetchOwnIdentities(request: APIRequestContext, session: Session) {
  const res = await request.get('/api/e2e/identity/me', { headers: session.headers })
  expect(res.ok(), await res.text()).toBeTruthy()
  return ((await res.json()) as { identities: Array<{ version: number; recoveryBackup: unknown }> }).identities
}

export async function openConversation(request: APIRequestContext, from: Session, toUserId: string) {
  const res = await request.post('/api/chat/conversations', {
    headers: from.headers,
    data: { kind: 'PRIVATE', participantIds: [toUserId] },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  return ((await res.json()) as { id: string }).id
}

export async function setConversationEncryption(
  request: APIRequestContext,
  session: Session,
  conversationId: string,
  enabled: boolean
) {
  const res = await request.put(`/api/chat/conversations/${conversationId}/encryption`, {
    headers: session.headers,
    data: { enabled },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
}

export interface StoredMessage {
  id: string
  authorId: string
  kind: string
  content: string | null
  attachmentUrl: string | null
  encryption: string
  encryptedPayload: unknown
}

export async function listMessages(
  request: APIRequestContext,
  session: Session,
  conversationId: string
): Promise<StoredMessage[]> {
  const res = await request.get(`/api/chat/conversations/${conversationId}/messages?take=100`, {
    headers: session.headers,
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  return ((await res.json()) as { items: StoredMessage[] }).items
}

/** Uploads an encrypted photo the way the app does: an opaque .bin blob. */
export async function uploadEncryptedPhoto(request: APIRequestContext, session: Session, photo: Buffer) {
  const sealed = encryptAttachment(new Uint8Array(photo))
  const res = await request.post('/api/uploads/encrypted', {
    headers: session.headers,
    multipart: {
      file: { name: 'photo.bin', mimeType: 'application/octet-stream', buffer: Buffer.from(sealed.data) },
    },
  })
  expect(res.status(), await res.text()).toBe(201)
  const { url } = (await res.json()) as { url: string }
  expect(url).toMatch(/^\/uploads\/[0-9a-f-]{36}\.bin$/)
  return { url, key: sealed.key, nonce: sealed.nonce, size: photo.length }
}

export async function sendEncrypted(
  request: APIRequestContext,
  options: {
    from: Session
    keys: E2eIdentityKeys
    conversationId: string
    recipient: E2ePublicIdentity
    text?: string
    photo?: { url: string; key: string; nonce: string; size: number }
  }
): Promise<StoredMessage> {
  const payload = encryptMessage({
    conversationId: options.conversationId,
    sender: options.keys,
    recipients: [options.recipient],
    content: {
      mid: newMessageId(),
      ...(options.text ? { text: options.text } : {}),
      ...(options.photo
        ? {
            attachment: {
              url: options.photo.url,
              key: options.photo.key,
              nonce: options.photo.nonce,
              mime: 'image/jpeg',
              size: options.photo.size,
            },
          }
        : {}),
    },
  })
  const res = await request.post(`/api/chat/conversations/${options.conversationId}/messages`, {
    headers: options.from.headers,
    data: {
      encryption: 'v1',
      encryptedPayload: payload,
      ...(options.photo ? { attachmentUrl: options.photo.url } : {}),
    },
  })
  expect(res.ok(), await res.text()).toBeTruthy()
  const message = (await res.json()) as StoredMessage
  expect(message.content, 'the server stores no plaintext for an encrypted message').toBeNull()
  return message
}

/** Verifies and decrypts a stored message exactly as the app would. */
export function readMessage(
  message: Pick<StoredMessage, 'authorId' | 'encryptedPayload'>,
  conversationId: string,
  sender: E2ePublicIdentity,
  myKeys: E2eIdentityKeys[]
) {
  return decryptMessage({
    payload: message.encryptedPayload,
    conversationId,
    authorId: message.authorId,
    senderIdentity: sender,
    myKeys,
  })
}

/** Downloads an encrypted photo blob and decrypts it with the key from its message. */
export async function readPhoto(
  request: APIRequestContext,
  session: Session,
  attachment: { url: string; key: string; nonce: string }
) {
  const res = await request.get(attachment.url, { headers: session.headers })
  expect(res.status(), `GET ${attachment.url}`).toBe(200)
  return Buffer.from(decryptAttachment(new Uint8Array(await res.body()), attachment.key, attachment.nonce))
}

export { publicIdentity }
