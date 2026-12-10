---
title: End-to-end encryption protocol
sidebar_label: E2E encryption protocol
---

# End-to-end encryption protocol

This page is the design reference for end-to-end encrypted direct messages (issue #506). Read it before changing anything under `packages/api-client/src/e2e/`, `mobile/src/e2e/` or `backend/src/routes/e2e.ts`, and review changes against it. For the user-facing description see [Chat](/docs/chat#encrypted-private-messages); for the routes see the `e2e.ts` and `chat.ts` rows in the [backend reference](./backend-reference.md).

:::warning Formats are forever
Every format a client ever sent must stay decryptable by every later app version. Never change the meaning of an existing field, domain label or version number. Add a new version instead, with a new fixture in `packages/api-client/src/__tests__/fixtures/`. CI decrypts `e2e-v1.json` on every run, and that file and `src/e2e/` are owned by the maintainer in `.github/CODEOWNERS`.
:::

## Goals and threat model

**Protects against** a server operator, a compromised server, or a leaked database or backup reading the **content** of a private message: its text and photos.

**Does not protect against**:

- **Metadata.** The server sees who talks to whom, when, how often, message sizes and reply links.
- **Withholding, reordering or replaying.** The server can drop or delay messages, or store a ciphertext twice. Clients drop replays whose plaintext `mid` they have already shown (`dedupeByMid` in `mobile/src/e2e/decrypt.ts`), but nothing detects a missing message.
- **Key substitution without verification.** The server publishes everyone's public keys. A malicious server could publish its own key for a contact. Clients pin the first identity they see for a contact, its version and **both** public keys, and show a banner when any of them changes (`mobile/src/e2e/contactPin.ts`). Messages are sealed to the box key, so a swapped box key under an unchanged signing key is flagged too. An older version than the pinned one is never re-pinned: the notice stays until the pinned version is served again. A changed key is also **blocked, not just flagged**: before sealing, `sendEncryptedMessage` checks the identity it just fetched against the pin (`checkPeerAgainstPin`), and refuses to send while it differs, while a change is unacknowledged, and always for an older version. So no message is sealed to a substituted key before the user has seen the notice. Only comparing the **safety code** in person rules out substitution of a key the client has never seen.
- **Downgrade to plaintext, with consent.** Every reason the app falls back to plaintext comes from the server: the `/server-info` feature list and policy, `encryptionDisabledAt`, an empty identity list for the contact, or a newer identity of mine this device lacks. A server can fake any of them. It can't do it silently: once a conversation has been encrypted (the contact is pinned or it holds `v1` messages), `decideSend` (`mobile/src/e2e/sendRule.ts`) marks such a fallback `confirm`, the banner names the reason, and the user confirms "Send unencrypted" before anything is uploaded or sent. A photo stays on the phone until then. The only exemption is an opt-out this device made itself in this app session: the server's `encryptionDisabledById` is its own claim. A user who confirms has sent that message in plaintext.
- **Past messages after a key leak.** There is **no forward secrecy** and no ratchet: one long-term identity per user opens every message sealed to it. This is a deliberate trade-off. Without per-session state there is nothing that can fall out of sync between devices, and one identity can be shared by all of a user's phones.
- **A compromised device**, and anything delivered as code by the server itself. This is why the web app does not encrypt: the server serves its JavaScript (see [Why web can't encrypt](#why-web-cant-encrypt)).
- **Family chats.** Only one-to-one `PRIVATE` conversations are encrypted.

## Building blocks

All primitives come from the audited `@noble` libraries and are only called from `src/e2e/primitives.ts`. Nothing is home-grown cryptography; the other files only combine these primitives.

| Purpose | Primitive |
| --- | --- |
| Signatures | Ed25519 |
| Key agreement | X25519 |
| Symmetric encryption | XChaCha20-Poly1305 (32-byte key, 24-byte random nonce) |
| Key derivation | HKDF-SHA256, 32-byte output |
| Safety code | SHA-512 |
| Randomness | `crypto.getRandomValues` (polyfilled on Hermes) |

**Canonical encoding.** Everything that is signed, used as AAD or used as a salt goes through `canonical(parts)` (`src/e2e/encoding.ts`): each part, a UTF-8 string or raw bytes, is written as a 4-byte big-endian length followed by the bytes. Concatenation is unambiguous, so no two different lists produce the same bytes.

**Domain separation.** Every use carries its own label, all prefixed `famlin-e2e-v1/`:

| Label | Used for |
| --- | --- |
| `message-content` | AAD of the message body |
| `message-key` | HKDF info when sealing a content key |
| `message-key-aad` | AAD of a sealed content key |
| `message-signature` | Prefix of the signed bytes |
| `attachment` | AAD of an attachment blob |
| `recovery` / `recovery-aad` | Recovery backup KDF info / AAD |
| `transfer` / `transfer-aad` | Device hand-over HKDF info / AAD |
| `safety-code` | Safety code hash input |

**Sealed box** (`sealTo` / `openSealed`). To encrypt a secret to someone's X25519 public key: generate an ephemeral X25519 key pair, compute the shared secret, derive a key with HKDF-SHA256 (salt = `canonical([epk, recipientPublicKey])`, info = the label), then encrypt with XChaCha20-Poly1305 and a random nonce under the caller's AAD. The output is `{epk, nonce, ct}`, all base64.

## Identity

One **identity** per user, not per device: an Ed25519 signing key pair plus an X25519 box key pair (`generateIdentity`). The private half lives only on the user's devices. The public half is published with `POST /api/e2e/identity` as `{version, signPublicKey, boxPublicKey}`.

- **Versions** start at 1. A key reset ("Start over") publishes `version = latest + 1`; the server rejects anything else (409). Old versions stay published so their signatures still verify, and devices keep every private version they hold so old messages stay readable.
- **Senders always seal to each participant's latest version.** The server rejects a message sealed to an older one (409 `errors.e2eKeyVersionStale`), so a client that missed a reset refetches and retries.
- **Keys are stored on the device before they are published.** `createIdentity` writes them as *pending* (`addPendingKeys` in `mobile/src/e2e/keyStore.ts`) and `createBackup` does the same with the new recovery code, so a crash or lost response after the server accepted them can't leave a published identity (or backup) that no device holds. `reconcilePending` (`mobile/src/e2e/actions.ts`, run after every fetch of your own identities) adopts pending keys the server published, drops those whose version the server holds with other keys, and promotes a pending code only if it opens the server's backup.
- **Any keys that arrive from outside** (restore, device transfer) are checked with `assertKeysMatchIdentity`: the public keys derived from the private ones must equal what the server publishes. A relay therefore can't plant its own keys on a device.

## Message format (`v1`)

A message is stored as `ChatMessage.encryption = 'v1'`, `content = null`, with `encryptedPayload`:

```ts
{
  v: 1,
  senderKeyVersion: number,
  nonce: string,          // body nonce
  ct: string,             // encrypted body
  keys: [{ userId, keyVersion, epk, nonce, wk }],  // content key sealed per participant
  sig: string,            // Ed25519 signature
}
```

**Encrypting** (`encryptMessage`):

1. The plaintext is `JSON.stringify(content)`, where `content` is `{mid, text?, attachment?}` and `mid` is 16 random bytes.
2. A fresh random 32-byte content key encrypts it, with AAD `canonical(['famlin-e2e-v1/message-content', conversationId, authorId])`. The body can't be moved to another conversation or re-attributed.
3. The content key is sealed separately to every participant, **including the sender**. Each seal uses the label `message-key` and AAD `canonical([..message-key-aad, conversationId, authorId, userId, keyVersion])`. The entries are sorted by `userId`, then `keyVersion`.
4. The sender signs `canonical(['famlin-e2e-v1/message-signature', conversationId, authorId, senderKeyVersion, nonce, ct, ...each key entry's fields in order])`.

The app keeps decrypted content in memory (`mobile/src/e2e/cache.ts`) only for the exact conversation, author and signature it was verified for: message ids come from the server, so a reused id never gets someone else's plaintext without a fresh check. Decrypted photos are cached on disk by blob and key, never by message id.

**Decrypting** (`decryptMessage`) checks in this order and fails closed:

1. Strict shape parse. An unknown `v` gives `unknown_version`, so the app shows "update the app" rather than an error.
2. The sender identity used must be the author's at `senderKeyVersion` (`sender_key_mismatch`).
3. **Verify the signature before opening anything** (`bad_signature`). A server that rewrote the key list or the author gets an error, not attacker-chosen plaintext.
4. Find a key entry for one of this device's identity versions (`no_key_for_me`), open it, then decrypt the body and validate the content shape.

The server checks shape only: one key entry per participant at their latest version. It can't check the signature without trusting itself, and doesn't need to.

## Attachments

Photos are encrypted whole, in memory, with a fresh key and nonce (`encryptAttachment`, constant AAD `famlin-e2e-v1/attachment`). They're uploaded as an opaque blob to `POST /api/uploads/encrypted` (`/uploads/<uuid>.bin`, `Upload.mediaKind = 'encrypted'`, never resized or given variants). The blob's `url`, `key`, `nonce`, `mime` and `size`, plus an optional tiny inline thumbnail, travel inside the signed and encrypted message content. The key alone binds the blob to that message. Videos are not supported in v1, because a whole-file AEAD doesn't fit large files; a chunked format would be a v2.

## Getting keys onto a new device

There are three ways:

1. **OS key sync** (`mobile/modules/famlin-key-sync`, a local Expo module): iCloud Keychain synchronizable items on iOS, Google Block Store on Android. This is automatic on a phone signed in to the same Apple or Google account. It is the only native code in the feature; see [Maintenance](#maintenance).
2. **Device hand-over** (`src/e2e/transfer.ts`). The new device creates a one-time X25519 key pair and a random session id, and shows `famlin-e2e-transfer:1:<sessionId>:<publicKey>` as a QR code. The old device scans it and seals `{userId, version, signPrivateKey, boxPrivateKey}` to that key (label `transfer`, AAD `[transfer-aad, sessionId, userId]`). The server only relays the sealed box (`PUT`/`GET /api/e2e/transfers/:sessionId`, in memory, 10-minute TTL, read once by the same user, at most 3 pending per account). The new device verifies the keys with `assertKeysMatchIdentity`.
3. **Recovery code** (`src/e2e/recovery.ts`): 160 random bits, shown as 32 Crockford base32 characters in groups of 4. It is **always generated, never chosen by the user**, so the plain HKDF (with a random salt) needs no slow password hash: offline guessing against the server's copy is infeasible. The backup `{v, salt, nonce, ct}` is stored on the server with the identity.

## Safety code

`safetyCode(a, b)` hashes both users' ids and public keys, ordered by user id so both sides get the same result, with SHA-512 under `safety-code`. It shows the first 60 bytes as 12 groups of 5 digits. Comparing it in person, or scanning each other's QR code, proves the server hasn't swapped keys. A verified code is stored with the contact pin and stops counting as verified once that contact's key changes.

## Why web can't encrypt

The web app's JavaScript is served by the same Famlin server the encryption is meant to protect against. A modified bundle could read a key out of the browser without any trace, so encrypting in the browser would weaken the guarantee for everyone the user talks to. Mobile code comes signed from the app stores. Web shows encrypted messages as a lock and sends plaintext, marked "Not encrypted". Changing this needs an explicit, opt-in design: linking the browser by QR, a clear warning, and an admin setting. It is not a client-only change.

## Maintenance

- **Adding a format**: add a new `v` (or a new label) and keep every old decode path. Add a fixture with a deterministic sample that CI decrypts. Never "fix" an old format in place.
- **Bumping `@noble/*`**: v2 renames APIs (`randomPrivateKey` → `randomSecretKey`, among others). Only `primitives.ts` should need changes, and the fixtures must still decrypt.
- **The key-sync native module** has to keep building across Expo SDK upgrades. CI can't exercise iCloud Keychain or Block Store, so test "new phone restores automatically" on a real iOS and Android device before each release that touches it, or an SDK upgrade.
- **Every new chat feature** (edits, reactions, group DMs) needs an encrypted variant decided up front. Group DMs already fit the format (`keys` has one entry per participant), but key changes per member need their own design.
- **Export/restore**: identities (`data/e2e-identities.json`) round-trip in the admin backup. The server never holds plaintext of an encrypted message, so every export carries only ciphertext.
