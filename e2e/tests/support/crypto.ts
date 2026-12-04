// The real end-to-end encryption code the mobile app runs, straight from the
// shared API client's source (not a copy), so these tests encrypt and decrypt
// exactly as a phone does. Its @noble dependencies resolve from the root
// workspace, so run `npm ci` at the repo root before these tests (CI does).
export {
  decryptAttachment,
  decryptMessage,
  encryptAttachment,
  encryptMessage,
  fromBase64,
  generateIdentity,
  generateRecoveryCode,
  newMessageId,
  openRecoveryBackup,
  publicIdentity,
  sealRecoveryBackup,
  toBase64,
} from '../../../packages/api-client/src/e2e/index'
export type {
  E2eIdentityKeys,
  E2eMessagePayloadV1,
  E2ePublicIdentity,
  E2eRecoveryBackupV1,
} from '../../../packages/api-client/src/e2e/index'
