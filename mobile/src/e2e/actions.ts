import type { QueryClient } from '@tanstack/react-query'
import {
  type E2eIdentityKeys,
  createTransferRequest,
  E2eError,
  e2eMyIdentitiesQueryKey,
  formatRecoveryCode,
  generateIdentity,
  generateRecoveryCode,
  normalizeRecoveryCode,
  openRecoveryBackup,
  openTransfer,
  publishE2eIdentity,
  putE2eTransfer,
  sealRecoveryBackup,
  sealTransfer,
  takeE2eTransfer,
  updateE2eRecoveryBackup,
  type E2eOwnIdentity,
} from '@famlin/api-client'
import { useE2eKeysStore } from '@/e2e/keysStore'
import {
  addPendingKeys,
  clearPendingRecovery,
  loadPendingKeys,
  loadPendingRecovery,
  removePendingKeys,
  savePendingRecovery,
  type E2eScope,
} from '@/e2e/keyStore'

const TRANSFER_POLL_MS = 2000
const TRANSFER_TIMEOUT_MS = 10 * 60 * 1000

function publicOf(identity: E2eOwnIdentity, userId: string) {
  return {
    userId,
    version: identity.version,
    signPublicKey: identity.signPublicKey,
    boxPublicKey: identity.boxPublicKey,
  }
}

function refreshIdentities(queryClient: QueryClient) {
  return queryClient.invalidateQueries({ queryKey: e2eMyIdentitiesQueryKey() })
}

const setupInFlight = new Map<string, Promise<void>>()

/** The account an action starts for: captured once, so an account switch mid-flight can't redirect its writes. */
function scopeFor(userId: string): E2eScope {
  const { scope } = useE2eKeysStore.getState()
  if (!scope || scope.userId !== userId) throw new Error('e2e: no scope')
  return scope
}

type PublicKeys = Pick<E2eIdentityKeys, 'version' | 'signPublicKey' | 'boxPublicKey'>

function sameIdentity(keys: PublicKeys, identity: PublicKeys): boolean {
  return (
    keys.version === identity.version &&
    keys.signPublicKey === identity.signPublicKey &&
    keys.boxPublicKey === identity.boxPublicKey
  )
}

/**
 * Settle what createIdentity/createBackup wrote to the device before their
 * server call, against what the server now publishes. Keys the server
 * published are adopted; keys whose version the server holds with other keys
 * lost a race and are dropped; anything else (not on the server yet, or the
 * request may still be in flight) is kept for a later look. A pending
 * recovery code is promoted iff it opens the server's backup.
 */
const reconciled = new WeakSet<E2eOwnIdentity[]>()

/** reconcilePending, at most once per fetched identity list (every useE2e caller shares it). */
export function reconcilePendingOnce(scope: E2eScope, serverIdentities: E2eOwnIdentity[]): void {
  if (reconciled.has(serverIdentities)) return
  reconciled.add(serverIdentities)
  void reconcilePending(scope, serverIdentities).catch(() => {
    // Best effort: tried again with the next identity fetch.
    reconciled.delete(serverIdentities)
  })
}

export async function reconcilePending(scope: E2eScope, serverIdentities: E2eOwnIdentity[]): Promise<void> {
  const pending = await loadPendingKeys(scope)
  for (const keys of pending) {
    const published = serverIdentities.find((identity) => identity.version === keys.version)
    if (!published) continue
    if (sameIdentity(keys, published)) await useE2eKeysStore.getState().addKeys(keys, undefined, { scope })
  }
  if (pending.length > 0) {
    await removePendingKeys(scope, (keys) => serverIdentities.some((identity) => identity.version === keys.version))
  }

  const pendingCode = await loadPendingRecovery(scope)
  if (pendingCode) {
    const identity = serverIdentities.find((candidate) => candidate.version === pendingCode.version)
    let opens = false
    if (identity?.recoveryBackup) {
      try {
        openRecoveryBackup(identity.recoveryBackup, pendingCode.code, publicOf(identity, scope.userId))
        opens = true
      } catch {
        opens = false
      }
    }
    if (opens) await useE2eKeysStore.getState().setRecovery({ code: pendingCode.code, confirmed: false }, scope)
    // Otherwise kept while its upload may still land (it is retried against
    // every fetch, and the next createBackup replaces it), unless its identity
    // is no longer the latest: then that backup can never matter again.
    const latestVersion = Math.max(0, ...serverIdentities.map((candidate) => candidate.version))
    if (opens || pendingCode.version < latestVersion) await clearPendingRecovery(scope)
  }
}

/**
 * Creates this account's identity (version 1, or latest + 1 on a reset) and
 * publishes it WITHOUT a recovery backup: encryption simply works, and a
 * backup is offered later (createBackup). Concurrent callers share one
 * request. The keys are stored on the device (as pending) before the
 * publish, see reconcilePending. On a 409 (another device published first)
 * the identities are refetched, which turns the status into needsRestore;
 * nothing is retried.
 */
export function createIdentity(opts: {
  userId: string
  serverIdentities: E2eOwnIdentity[]
  queryClient: QueryClient
}): Promise<void> {
  const flightKey = opts.userId
  const existing = setupInFlight.get(flightKey)
  if (existing) return existing
  const task = (async () => {
    const scope = scopeFor(opts.userId)
    const version = Math.max(0, ...opts.serverIdentities.map((identity) => identity.version)) + 1
    const keys = generateIdentity(opts.userId, version)
    // On the device first: if the publish lands but this never hears back
    // (killed, offline), reconcilePending adopts the keys instead of leaving
    // a published identity nobody holds.
    await addPendingKeys(scope, keys)
    try {
      await publishE2eIdentity({
        version,
        signPublicKey: keys.signPublicKey,
        boxPublicKey: keys.boxPublicKey,
      })
    } catch (error) {
      await refreshIdentities(opts.queryClient)
      throw error
    }
    await useE2eKeysStore.getState().addKeys(keys, undefined, { scope })
    await removePendingKeys(scope, (pending) => sameIdentity(pending, keys))
    await refreshIdentities(opts.queryClient)
  })().finally(() => setupInFlight.delete(flightKey))
  setupInFlight.set(flightKey, task)
  return task
}

export async function confirmRecoverySaved(): Promise<void> {
  const { recovery, setRecovery } = useE2eKeysStore.getState()
  if (recovery) await setRecovery({ ...recovery, confirmed: true })
}

export type BackupMethod = 'recoveryCode'

/**
 * The one place a backup of the identity is created (and so the one place
 * that touches `recoveryBackup`, with restoreWithCode below). Today the only
 * method is a recovery code; others (e.g. a passkey) plug in here.
 */
export async function createBackup(
  method: BackupMethod,
  opts: { latestVersion: number; queryClient: QueryClient }
): Promise<{ code: string }> {
  const { keys, scope, setRecovery } = useE2eKeysStore.getState()
  const latest = keys.find((candidate) => candidate.version === opts.latestVersion)
  if (!latest || !scope) throw new E2eError('identity_mismatch')
  if (method !== 'recoveryCode') throw new E2eError('unknown_version')
  const code = generateRecoveryCode()
  // Kept on the device before the upload replaces the server's backup, so the
  // only code that opens it is never lost (see reconcilePending).
  await savePendingRecovery(scope, { version: latest.version, code })
  await updateE2eRecoveryBackup(latest.version, sealRecoveryBackup(latest, code))
  await setRecovery({ code, confirmed: false }, scope)
  await clearPendingRecovery(scope)
  await refreshIdentities(opts.queryClient)
  return { code }
}

/** Restore the latest identity's keys with the recovery code. Throws E2eError (wrong/invalid code). */
export async function restoreWithCode(opts: {
  userId: string
  code: string
  latest: E2eOwnIdentity
  queryClient: QueryClient
}): Promise<void> {
  if (!opts.latest.recoveryBackup) throw new E2eError('corrupt')
  const scope = scopeFor(opts.userId)
  const keys = openRecoveryBackup(opts.latest.recoveryBackup, opts.code, publicOf(opts.latest, opts.userId))
  const code = formatRecoveryCode(normalizeRecoveryCode(opts.code))
  await useE2eKeysStore.getState().addKeys(keys, { code, confirmed: true }, { scope })
  await refreshIdentities(opts.queryClient)
}

export interface TransferSession {
  /** What to show as a QR code. */
  qr: string
  /** Resolves once the keys arrived and were stored; rejects on timeout or cancel. */
  done: Promise<void>
  cancel: () => void
}

/** New device: show a QR, then wait for an existing device to hand the keys over. */
export function startTransfer(opts: {
  userId: string
  latest: E2eOwnIdentity
  queryClient: QueryClient
}): TransferSession {
  const request = createTransferRequest()
  let cancelled = false
  const done = (async () => {
    const scope = scopeFor(opts.userId)
    const deadline = Date.now() + TRANSFER_TIMEOUT_MS
    while (!cancelled && Date.now() < deadline) {
      const payload = await takeE2eTransfer(request.sessionId).catch(() => null)
      if (payload) {
        const keys = openTransfer(payload, request, publicOf(opts.latest, opts.userId))
        const existing = useE2eKeysStore.getState().recovery
        await useE2eKeysStore.getState().addKeys(keys, existing ?? undefined, { scope })
        await refreshIdentities(opts.queryClient)
        return
      }
      await new Promise((resolve) => setTimeout(resolve, TRANSFER_POLL_MS))
    }
    throw new Error(cancelled ? 'cancelled' : 'timeout')
  })()
  return { qr: request.qr, done, cancel: () => (cancelled = true) }
}

/** Existing device: seal the identity to the QR a new device is showing. */
export async function approveTransfer(opts: { qr: string; latestVersion: number }): Promise<void> {
  const keys = useE2eKeysStore.getState().keys.find((candidate) => candidate.version === opts.latestVersion)
  if (!keys) throw new E2eError('identity_mismatch')
  const { sessionId, payload } = sealTransfer(keys, opts.qr)
  await putE2eTransfer(sessionId, payload)
}
