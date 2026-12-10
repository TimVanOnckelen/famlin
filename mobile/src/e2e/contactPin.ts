import type { E2ePublicIdentity } from '@famlin/api-client'
import type { E2eContactPin } from '@/e2e/keyStore'

type PinnedIdentity = Pick<E2ePublicIdentity, 'version' | 'signPublicKey' | 'boxPublicKey'>

function pinOf(latest: PinnedIdentity, acknowledged: boolean): E2eContactPin {
  return {
    version: latest.version,
    signPublicKey: latest.signPublicKey,
    boxPublicKey: latest.boxPublicKey,
    acknowledged,
  }
}

/**
 * Trust on first sight: remember the latest identity version and BOTH public
 * keys we saw for a contact. Messages are sealed to the box key, so a server
 * swapping only that key must be flagged just like a new signing key. When
 * anything changes, flag it until the user dismisses the notice. `changed` is
 * what the conversation banner shows.
 */
export function evaluateContactPin(
  previous: E2eContactPin | undefined,
  latest: PinnedIdentity
): { pin: E2eContactPin; changed: boolean; write: boolean } {
  if (!previous) return { pin: pinOf(latest, true), changed: false, write: true }

  const sameVersion = previous.version === latest.version
  const sameSign = previous.signPublicKey === latest.signPublicKey
  // Pins written before the box key was pinned: adopt it once, quietly, as
  // long as nothing else about the identity changed.
  if (sameVersion && sameSign && previous.boxPublicKey === undefined) {
    return { pin: { ...previous, boxPublicKey: latest.boxPublicKey }, changed: !previous.acknowledged, write: true }
  }
  if (sameVersion && sameSign && previous.boxPublicKey === latest.boxPublicKey) {
    return { pin: previous, changed: !previous.acknowledged, write: false }
  }
  // Only a newer version is a legitimate reset. An older one (a rolled-back
  // identity) is never re-pinned: the notice stays until the server serves
  // the pinned version again, and dismissing it doesn't adopt the old keys.
  if (latest.version < previous.version) {
    return { pin: { ...previous, acknowledged: false }, changed: true, write: false }
  }
  return { pin: pinOf(latest, false), changed: true, write: true }
}

export function isSafetyCodeVerified(pin: E2eContactPin | undefined, currentSafetyCode: string | null): boolean {
  return !!pin?.verifiedSafetyCode && pin.verifiedSafetyCode === currentSafetyCode
}

export type PeerKeyCheck = 'ok' | 'changed' | 'rolledBack'

/**
 * Whether a message may be sealed to `peer`, the identity the server just
 * served. A key that differs from the pinned one, or a pending change the
 * user hasn't acknowledged, blocks the send: otherwise the message would
 * already be sealed to a server-chosen key before the notice even showed. An
 * older version than the pin is never accepted. No pin yet is trust on first
 * sight, which the conversation then pins.
 */
export function checkPeerAgainstPin(pin: E2eContactPin | undefined, peer: PinnedIdentity): PeerKeyCheck {
  if (!pin) return 'ok'
  if (peer.version < pin.version) return 'rolledBack'
  const same =
    peer.version === pin.version &&
    peer.signPublicKey === pin.signPublicKey &&
    (pin.boxPublicKey === undefined || peer.boxPublicKey === pin.boxPublicKey)
  if (!same) return 'changed'
  return pin.acknowledged ? 'ok' : 'changed'
}
