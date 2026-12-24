// The wire shapes of /api/personal-immich; keep in step with
// packages/api-client/src/personalImmich.ts.
export interface PersonalImmichConnection {
  enabled: boolean
  ssoAvailable: boolean
  status: 'disconnected' | 'connected' | 'reconnect' | 'disconnecting' | 'disconnectFailed'
  account: { name: string; email: string } | null
  keyPreview: string | null
  sharedCount: number
  disconnect: { mode: 'keep' | 'remove'; remaining: number; failed: number } | null
}

export type PersonalImmichTestResult =
  | { ok: true; account: { name: string; email: string } }
  | { ok: false; error: 'unreachable' | 'unauthorized' }
  | { ok: false; error: 'missingPermissions'; missing: string[] }

export interface PersonalImmichPhoto {
  assetId: string
  type: 'IMAGE' | 'VIDEO'
  takenAt: string
  width: number | null
  height: number | null
  durationSeconds: number | null
  thumbnailUrl: string
  previewUrl: string
  videoUrl: string | null
}
