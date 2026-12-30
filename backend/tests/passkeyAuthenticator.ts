// A software WebAuthn authenticator for tests: makes the registration and
// sign-in responses a browser would hand to the server (ES256, attestation
// format "none", user verified).
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from 'node:crypto'

const b64u = (data: Buffer | string) => Buffer.from(data).toString('base64url')

// Just enough CBOR for an attestation object and a COSE key.
function cbor(value: unknown): Buffer {
  const head = (major: number, n: number) => {
    if (n < 24) return Buffer.from([(major << 5) | n])
    if (n < 256) return Buffer.from([(major << 5) | 24, n])
    return Buffer.from([(major << 5) | 25, n >> 8, n & 255])
  }
  if (typeof value === 'number') return value >= 0 ? head(0, value) : head(1, -1 - value)
  if (typeof value === 'string') return Buffer.concat([head(3, Buffer.byteLength(value)), Buffer.from(value)])
  if (Buffer.isBuffer(value)) return Buffer.concat([head(2, value.length), value])
  if (value instanceof Map) {
    return Buffer.concat([head(5, value.size), ...[...value].flatMap(([k, v]) => [cbor(k), cbor(v)])])
  }
  throw new Error('unsupported CBOR value')
}

export interface VirtualPasskey {
  credentialId: string
  privateKey: KeyObject
  counter: number
}

export function createVirtualAuthenticator(origin: string, rpId = new URL(origin).hostname) {
  const rpIdHash = () => createHash('sha256').update(rpId).digest()
  const clientData = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin, crossOrigin: false }))

  return {
    // `userVerified: false` makes a response the server must refuse.
    register(options: { challenge: string }, { userVerified = true } = {}) {
      const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' })
      const jwk = publicKey.export({ format: 'jwk' })
      const id = randomBytes(16)
      const coseKey = cbor(
        new Map<number, unknown>([
          [1, 2],
          [3, -7],
          [-1, 1],
          [-2, Buffer.from(jwk.x!, 'base64url')],
          [-3, Buffer.from(jwk.y!, 'base64url')],
        ])
      )
      const flags = 0x01 | (userVerified ? 0x04 : 0) | 0x40
      const length = Buffer.alloc(2)
      length.writeUInt16BE(id.length)
      const authData = Buffer.concat([
        rpIdHash(),
        Buffer.from([flags]),
        Buffer.alloc(4),
        Buffer.alloc(16),
        length,
        id,
        coseKey,
      ])
      const attestationObject = cbor(
        new Map<string, unknown>([
          ['fmt', 'none'],
          ['attStmt', new Map()],
          ['authData', authData],
        ])
      )
      const passkey: VirtualPasskey = { credentialId: b64u(id), privateKey, counter: 0 }
      const response = {
        id: passkey.credentialId,
        rawId: passkey.credentialId,
        type: 'public-key',
        response: {
          clientDataJSON: b64u(clientData('webauthn.create', options.challenge)),
          attestationObject: b64u(attestationObject),
          transports: ['internal'],
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      }
      return { passkey, response }
    },

    login(passkey: VirtualPasskey, options: { challenge: string }, { userVerified = true } = {}) {
      const counter = Buffer.alloc(4)
      counter.writeUInt32BE(++passkey.counter)
      const flags = 0x01 | (userVerified ? 0x04 : 0)
      const authData = Buffer.concat([rpIdHash(), Buffer.from([flags]), counter])
      const clientDataJSON = clientData('webauthn.get', options.challenge)
      const signature = createSign('SHA256')
        .update(Buffer.concat([authData, createHash('sha256').update(clientDataJSON).digest()]))
        .sign(passkey.privateKey)
      return {
        id: passkey.credentialId,
        rawId: passkey.credentialId,
        type: 'public-key',
        response: {
          clientDataJSON: b64u(clientDataJSON),
          authenticatorData: b64u(authData),
          signature: b64u(signature),
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform',
      }
    },
  }
}
