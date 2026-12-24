import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto'
import { config } from '../../config.js'

// At-rest encryption of members' Immich API keys (issue #660): AES-256-GCM
// with a key derived from JWT_SECRET, which every container already shares.
// Rotating JWT_SECRET makes the stored keys unreadable, so members reconnect.
// The user id is bound in as associated data: a ciphertext copied onto
// another user's row doesn't decrypt.
const VERSION = 'v1'
const IV_BYTES = 12
const TAG_BYTES = 16

// `purpose` is the HKDF label, so one kind of ciphertext never opens as
// another.
const derivedKey = (purpose: string) => Buffer.from(hkdfSync('sha256', config.JWT_SECRET, '', purpose, 32))

export function sealText(purpose: string, context: string, text: string): string {
  const iv = randomBytes(IV_BYTES)
  const cipher = createCipheriv('aes-256-gcm', derivedKey(purpose), iv)
  cipher.setAAD(Buffer.from(context))
  const data = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
  return `${VERSION}.${Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64url')}`
}

// Null when it can't be decrypted (rotated secret, tampered or foreign value).
export function openText(purpose: string, context: string, stored: string): string | null {
  const [version, payload, ...rest] = stored.split('.')
  if (version !== VERSION || !payload || rest.length > 0) return null
  try {
    const raw = Buffer.from(payload, 'base64url')
    const decipher = createDecipheriv('aes-256-gcm', derivedKey(purpose), raw.subarray(0, IV_BYTES), {
      authTagLength: TAG_BYTES,
    })
    decipher.setAAD(Buffer.from(context))
    decipher.setAuthTag(raw.subarray(IV_BYTES, IV_BYTES + TAG_BYTES))
    return Buffer.concat([decipher.update(raw.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8')
  } catch {
    return null
  }
}

const KEY_PURPOSE = 'famlin/personal-immich-key/v1'

export const encryptPersonalKey = (apiKey: string, userId: string) => sealText(KEY_PURPOSE, userId, apiKey)

export const decryptPersonalKey = (stored: string, userId: string) => openText(KEY_PURPOSE, userId, stored)
