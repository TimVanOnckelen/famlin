import { api } from './client'
import { UPLOAD_TIMEOUT_MS } from './uploads'

// A member's own Immich account (issue #660, server feature
// `personalImmich`): browse the library and share from it. Every endpoint
// works on the caller's own account only and needs a signed-in session.

export interface PersonalImmichAccount {
  name: string
  email: string
}

// - 'disconnected': no account connected.
// - 'connected': usable.
// - 'reconnect': Immich rejects the saved key; paste a new one.
// - 'disconnecting': a keep/remove job is running.
// - 'disconnectFailed': some items couldn't be kept; the member decides.
export type PersonalImmichStatus = 'disconnected' | 'connected' | 'reconnect' | 'disconnecting' | 'disconnectFailed'

export interface PersonalImmichConnection {
  // Whether the admin allows it right now. While false nothing can be
  // connected, browsed or shared, but disconnecting still works.
  enabled: boolean
  // The admin set up "Connect with SSO": offer it first, the key as fallback.
  ssoAvailable: boolean
  status: PersonalImmichStatus
  account: PersonalImmichAccount | null
  // Last four characters of the key, for recognition only.
  keyPreview: string | null
  // How many shared photos/videos still depend on this Immich account.
  sharedCount: number
  disconnect: { mode: 'keep' | 'remove'; remaining: number; failed: number } | null
}

export type PersonalImmichTestResult =
  | { ok: true; account: PersonalImmichAccount }
  | { ok: false; error: 'unreachable' | 'unauthorized' }
  | { ok: false; error: 'missingPermissions'; missing: string[] }

export interface PersonalImmichPhoto {
  assetId: string
  type: 'IMAGE' | 'VIDEO'
  takenAt: string
  width: number | null
  height: number | null
  durationSeconds: number | null
  // Paths for getUploadUrl().
  thumbnailUrl: string
  previewUrl: string
  videoUrl: string | null
}

export interface PersonalImmichPhotoPage {
  items: PersonalImmichPhoto[]
  nextCursor: string | null
}

export interface PersonalImmichAlbum {
  id: string
  name: string
  assetCount: number
  // Someone else's album, shared with the member.
  sharedWithMe: boolean
  thumbnailUrl: string | null
}

// An ordinary, not yet attached upload: use `url` exactly like one returned
// by POST /api/uploads.
export interface PersonalImmichShare {
  assetId: string
  type: 'IMAGE' | 'VIDEO'
  url: string
  thumbnailUrl: string | null
}

export async function fetchPersonalImmichConnection(): Promise<PersonalImmichConnection> {
  // requires-feature: personalImmich
  return (await api.get<PersonalImmichConnection>('/personal-immich/connection')).data
}

export async function testPersonalImmichKey(apiKey: string): Promise<PersonalImmichTestResult> {
  // requires-feature: personalImmich
  return (await api.post<PersonalImmichTestResult>('/personal-immich/connection/test', { apiKey })).data
}

export async function connectPersonalImmich(apiKey: string): Promise<PersonalImmichConnection> {
  // requires-feature: personalImmich
  return (await api.put<PersonalImmichConnection>('/personal-immich/connection', { apiKey })).data
}

// Connecting through Immich's own SSO login. `start` returns the identity
// provider's URL to send the member to. It comes back at
// `<web origin>/profile#immich-sso?<query>` or `famlin://immich-sso?<query>`;
// pass that query, untouched, to `finish` in the same signed-in session.
export async function startPersonalImmichSso(platform: 'web' | 'mobile'): Promise<{ url: string }> {
  // requires-feature: personalImmich
  return (await api.post<{ url: string }>('/personal-immich/connection/sso/start', { platform })).data
}

export async function finishPersonalImmichSso(query: string): Promise<PersonalImmichConnection> {
  // requires-feature: personalImmich
  return (await api.post<PersonalImmichConnection>('/personal-immich/connection/sso/finish', { query })).data
}

// `skipFailed` (with 'keep'): finish anyway, leaving only the reduced copy of
// the items that can't be copied.
export async function disconnectPersonalImmich(
  sharedMedia: 'keep' | 'remove',
  skipFailed = false
): Promise<PersonalImmichConnection> {
  // requires-feature: personalImmich
  const response = await api.post<PersonalImmichConnection>('/personal-immich/connection/disconnect', {
    sharedMedia,
    skipFailed,
  })
  return response.data
}

export async function fetchPersonalImmichTimeline(opts?: {
  cursor?: string
  take?: number
  favorites?: boolean
}): Promise<PersonalImmichPhotoPage> {
  // requires-feature: personalImmich
  const response = await api.get<PersonalImmichPhotoPage>('/personal-immich/timeline', {
    params: { cursor: opts?.cursor, take: opts?.take, favorites: opts?.favorites ? 'true' : undefined },
  })
  return response.data
}

export async function fetchPersonalImmichAlbums(): Promise<PersonalImmichAlbum[]> {
  // requires-feature: personalImmich
  return (await api.get<PersonalImmichAlbum[]>('/personal-immich/albums')).data
}

export async function fetchPersonalImmichAlbumPhotos(
  albumId: string,
  opts?: { cursor?: string; take?: number }
): Promise<PersonalImmichPhotoPage> {
  // requires-feature: personalImmich
  const response = await api.get<PersonalImmichPhotoPage>(`/personal-immich/albums/${albumId}/photos`, {
    params: { cursor: opts?.cursor, take: opts?.take },
  })
  return response.data
}

// All or nothing. The server fetches a reduced copy of each item, so this can
// take a while.
export async function sharePersonalImmichPhotos(assetIds: string[]): Promise<PersonalImmichShare[]> {
  // requires-feature: personalImmich
  const response = await api.post<{ items: PersonalImmichShare[] }>(
    '/personal-immich/share',
    { assetIds },
    { timeout: UPLOAD_TIMEOUT_MS }
  )
  return response.data.items
}
