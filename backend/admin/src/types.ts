export interface GroupRef {
  id: string
  name: string
}

export interface User {
  id: string
  email: string
  name: string
  avatarUrl: string | null
  isAdmin: boolean
  // False for SSO-only accounts (never given a local password).
  hasPassword: boolean
  emailOnNewPost: boolean
  emailOnNewComment: boolean
  emailOnNewLike: boolean
  pushOnNewPost: boolean
  pushOnNewComment: boolean
  pushOnNewLike: boolean
  createdAt: string
  groups?: GroupRef[]
  // Admin user list only: the member protects their password sign-in with
  // two-step verification. Absent on older servers.
  twoFactorEnabled?: boolean
  // Admin user list only: how many passkeys the member has.
  passkeyCount?: number
}

export interface Group {
  id: string
  name: string
  description: string | null
  createdAt: string
  memberCount?: number
  // Raw stored list of post-type ids members may create in this group.
  // Empty (or absent, for groups fetched before this field existed) means
  // "all registered types allowed" — see PostTypeInfo / resolveAllowedPostTypes.
  allowedPostTypes?: string[]
  chitchatEnabled?: boolean
  // Stories on/off for this group — defaults to on (absent = older server).
  storiesEnabled?: boolean
}

// A registered post type, as reported by GET /api/admin/post-types.
export interface PostTypeInfo {
  id: string
}

// A user as returned by the group-members endpoint, carrying the join date.
export interface GroupMember extends User {
  joinedAt: string
  role: 'MEMBER' | 'ADMIN'
}

export interface GroupWithMembers extends Group {
  members: User[]
}

export interface ServerSettings {
  defaultLanguage: string
  appStoreUrl: string
  playStoreUrl: string
  publicUrl: string
  allowedEmails: string[]
  oidcName: string
  oidcIssuer: string
  oidcClientId: string
  // The secrets are write-only: the server always returns '' plus a
  // `…Set` flag. On save, '' keeps the stored value and null removes it.
  oidcClientSecret: string | null
  oidcClientSecretSet: boolean
  oidcScopes: string
  appleBundleIds: string
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPass: string | null
  smtpPassSet: boolean
  smtpFrom: string
  pushNotificationsEnabled: boolean
  emailNotificationsEnabled: boolean
  // ntfy, the alternative to Expo push: members subscribe with their own
  // topic on this server. '' = the public https://ntfy.sh.
  ntfyEnabled: boolean
  ntfyServerUrl: string
  ntfyAccessToken: string | null
  ntfyAccessTokenSet: boolean
  immichServerUrl: string
  immichPersonalEnabled: boolean
  immichPersonalSsoEnabled: boolean
  immichApiKey: string | null
  immichApiKeySet: boolean
  // Optional write key used only by the upload mirror (issue #420).
  immichMirrorApiKey: string | null
  immichMirrorApiKeySet: boolean
  localMediaPath: string
  updateCheckEnabled: boolean
  mcpEnabled: boolean
  // Write tools for AI assistants; only has an effect while mcpEnabled is on.
  mcpWriteEnabled: boolean
  // Passkey sign-in; needs `publicUrl` to be an https address. Absent on
  // older servers.
  passkeysEnabled?: boolean
  // Maps for post locations: OpenStreetMap (default), an own tile server, or off.
  mapProvider: 'openstreetmap' | 'custom' | 'off'
  mapTileUrl: string
  mapAttribution: string
  mapGeocodingUrl: string
  // Coordinate system of a custom tile server / geocoder; only effective
  // while mapProvider is 'custom'.
  mapTileCoordinateSystem: 'wgs84' | 'gcj02' | 'bd09'
  mapGeocodingCoordinateSystem: 'wgs84' | 'gcj02' | 'bd09'
  // Upload limits (issue #436), sent to the apps via /server-info.
  maxAttachments: number
  maxVideoDurationSeconds: number
  maxUploadSizeMb: number
  backupIncludeMedia: boolean
  backupEnabled: boolean
  backupSchedule: BackupSchedule
  backupHour: number
  backupRetention: number
}

export type BackupSchedule = 'daily' | 'weekly'

// GET /api/admin/status (backend/src/services/systemStatus.ts).
export type AlertCondition =
  'backup_failed' | 'backup_stale' | 'disk_low_uploads' | 'disk_low_backups' | 'webhook_disabled'

export interface ActiveAlert {
  condition: AlertCondition
  params: Record<string, string | number>
}

export interface UpdateNotice {
  current: string
  latest: string
  url: string
  breaking: boolean
  checkedAt: string
  updateAvailable: boolean
}

export type JobId =
  | 'onThisDay'
  | 'newAssets'
  | 'expireStories'
  | 'backup'
  | 'systemAlerts'
  | 'updateCheck'
  | 'pruneDiagnosticReports'
  | 'pruneWebhookDeliveries'
  | 'pruneNotifications'
  | 'mediaMirror'
  | 'themeCatalogCheck'
  | 'uploadScopeBackfill'

export interface JobStatus {
  job: JobId
  lastStartedAt: string | null
  lastFinishedAt: string | null
  lastOk: boolean | null
  lastError: string | null
  lastDurationMs: number | null
  lastSuccessAt: string | null
  lastFailureAt: string | null
  lastDetails: Record<string, unknown> | null
  running: boolean
}

// GET /api/admin/integrations (backend/src/services/integrations.ts).
export type IntegrationId = 'immich' | 'local' | 'sso' | 'apple' | 'email' | 'push' | 'ntfy' | 'storage'
export type IntegrationState = 'off' | 'ok' | 'attention' | 'failing'
export type IntegrationIssue =
  | 'checkFailed'
  | 'jobFailed'
  | 'mirrorFailures'
  | 'mirrorKeyMissing'
  | 'publicUrlMissing'
  | 'pushUnhealthy'
  | 'storageFallback'

export interface IntegrationSummary {
  // Immich only: members' own accounts.
  personal?: { enabled: boolean; connected: number; oauth: boolean | null }
  id: IntegrationId
  state: IntegrationState
  configured: boolean
  issues: IntegrationIssue[]
  check: IntegrationStatus | null
  // Status rows of the jobs that act on this integration.
  jobs: JobStatus[]
  usage: Record<string, string | number | boolean | null>
  // Photo sources: every family and what it uses.
  families?: IntegrationFamily[]
  // Push only.
  push?: SystemStatus['push']
}

export interface IntegrationFamily {
  groupId: string
  name: string
  albums: string[]
  mirror: { albumName: string; enabled: boolean; mirrored: number; failed: number } | null
}

export interface IntegrationsOverview {
  checkedAt: string | null
  integrations: IntegrationSummary[]
}

export interface AdminDevice {
  id: string
  installId: string
  platform: 'ios' | 'android'
  osVersion: string
  appVersion: string
  appBuild: string
  pushPermission: 'granted' | 'denied' | 'undetermined'
  user: Pick<User, 'id' | 'name' | 'email' | 'avatarUrl'>
}

// A performance report a member sent from the app (GET /api/admin/diagnostics).
// `data` is kind-specific; only feed_scroll exists today.
export interface DiagnosticReport {
  id: string
  kind: 'feed_scroll' | (string & {})
  platform: 'ios' | 'android'
  appVersion: string
  text: string
  data: {
    device?: string
    os?: string
    ui?: { hitchMsPerSecond: number }
    js?: { hitchMsPerSecond: number }
  }
  createdAt: string
  user: Pick<User, 'id' | 'name' | 'email' | 'avatarUrl'>
}

export interface DeviceSummary {
  total: number
  pushDenied: number
  versions: { appVersion: string; platform: 'ios' | 'android'; count: number }[]
}

export interface DiskUsage {
  path: string
  freeBytes: number
  totalBytes: number
  low: boolean
}

export interface PushWindow {
  attempts: number
  delivered: number
  failed: number
  failureRate: number | null
}

export interface SystemStatus {
  backups: {
    enabled: boolean
    schedule: BackupSchedule
    hour: number
    retention: number
    intervalMs: number
    nextRunAt: string | null
    running: boolean
    dir: string
    dirIsMount: boolean | null
    // New backups are encrypted.
    encrypted?: boolean
    dumps: { file: string; bytes: number; createdAt: string }[]
  }
  disk: { uploadsDriver: 'local' | 's3'; uploads: DiskUsage | null; backups: DiskUsage | null; sameVolume: boolean }
  jobs: JobStatus[]
  migrations: { latestApplied: string | null; appliedCount: number; pending: string[] | null; failed: string[] }
  push: { last24h: PushWindow; last7d: PushWindow; unhealthy: boolean }
  alerts: ActiveAlert[]
  update: UpdateNotice | null
}

export type IntegrationError = 'unreachable' | 'unauthorized' | 'not_found' | 'not_a_directory' | 'invalid_response'

export interface IntegrationStatus {
  configured: boolean
  ok: boolean | null
  error?: IntegrationError
}

// A media source members can pick photos from — mirrors the backend's
// provider registry (backend/src/services/media/registry.ts).
export type MediaProviderId = 'immich' | 'local'

export interface MediaAlbumSummary {
  id: string
  name: string
  assetCount: number
}

export type NewAssetMode = 'OFF' | 'MANUAL' | 'AUTO'

export interface MediaAlbumLink {
  id: string
  groupId: string
  provider: MediaProviderId
  externalAlbumId: string
  albumName: string
  createdAt: string
  newAssetMode: NewAssetMode
}

// GET /api/admin/groups/:id/media-mirror (backend/src/routes/adminMediaMirror.ts).
export interface MediaMirrorTarget {
  id: string
  groupId: string
  provider: 'immich'
  externalAlbumId: string
  albumName: string
  enabled: boolean
  mirrorSince: string
  createdAt: string
  lastSyncedAt: string | null
}

export interface MediaMirrorOverview {
  // Whether the Immich URL and upload key are saved.
  configured: boolean
  maxAttempts: number
  target: MediaMirrorTarget | null
  counts: { mirrored: number; failed: number }
  failures: { assetKey: string; attempts: number; lastError: string | null; updatedAt: string }[]
}

export type MediaMirrorAlbumChoice =
  { mode: 'create' } | { mode: 'existing'; externalAlbumId: string; albumName: string }

export interface MediaPerson {
  id: string
  name: string
  thumbnailDataUri: string | null
}

export interface MediaPersonLink {
  id: string
  provider: MediaProviderId
  externalPersonId: string
  label: string
  user: Pick<User, 'id' | 'name' | 'email' | 'avatarUrl'> | null
  createdAt: string
}

export interface Invite {
  id: string
  token: string
  link: string
  groupId: string
  email: string | null
  expiresAt: string | null
  usedAt: string | null
  usedBy: Pick<User, 'id' | 'name' | 'avatarUrl'> | null
  createdBy: Pick<User, 'id' | 'name'> | null
  createdAt: string
}

export interface OidcConfig {
  enabled: boolean
  name: string
  authorizationEndpoint: string
  tokenEndpoint: string
  clientId: string
  scopes: string
  // True when the provider requires a client secret (e.g. Google) — the
  // browser hands the authorization code to POST /oidc/exchange instead of
  // exchanging it itself.
  usesClientSecret: boolean
}

export interface ModerationPost {
  id: string
  content: string | null
  type: 'UPDATE' | 'MILESTONE'
  createdAt: string
  editedAt: string | null
  author: Pick<User, 'id' | 'name' | 'avatarUrl'>
  group: { id: string; name: string }
  commentCount: number
  likeCount: number
}

export interface ModerationComment {
  id: string
  content: string
  createdAt: string
  editedAt: string | null
  author: Pick<User, 'id' | 'name' | 'avatarUrl'>
  post: { id: string; content: string | null; group: { id: string; name: string } }
}

// A story as listed by GET /api/admin/content/stories — live stories and
// pinned Highlights only. Private replies are never exposed to admins.
export interface ModerationStory {
  id: string
  imageUrl: string
  createdAt: string
  expiresAt: string
  pinnedAt: string | null
  circleId: string | null
  author: Pick<User, 'id' | 'name' | 'avatarUrl'>
  group: { id: string; name: string }
  viewCount: number
  reactionCount: number
}

export interface PostPushResendResult {
  recipientCount: number
  tokenCount: number
  successCount: number
  failureCount: number
}

export interface PushDeliveryLog {
  id: string
  notifyType: string
  recipientCount: number
  tokenCount: number
  successCount: number
  failureCount: number
  createdAt: string
  post: { id: string; content: string | null; group: { id: string; name: string } } | null
  triggeredByAdmin: Pick<User, 'id' | 'name' | 'avatarUrl'> | null
}

export interface DashboardStats {
  counts: {
    users: number
    admins: number
    groups: number
    posts: number
    comments: number
    likes: number
  }
  postsByDay: { date: string; count: number }[]
  recentPosts: {
    id: string
    // Open discriminator, like Post.type itself — the dashboard labels every
    // registered type, not just UPDATE/MILESTONE.
    type: string
    createdAt: string
    authorName: string
    authorAvatarUrl: string | null
    groupName: string
    commentCount: number
    likeCount: number
  }[]
  topGroups: { id: string; name: string; postCount: number }[]
}

// Public endpoint (GET /api/auth/server-info) — no auth required. Only
// `version` and the store URLs (for the "Connect the mobile app" card) are
// used; `minAppVersion` etc. aren't consumed here.
export interface ServerInfo {
  version: string
  appStoreUrl?: string | null
  playStoreUrl?: string | null
  readOnly?: boolean
}

// Per-family branding (issue #164). The palette is derived server-side; the
// admin UI only previews what the server computes.
export type BrandSemanticFamily = 'circle' | 'milestone' | 'trip'

export interface DerivedBrand {
  seed: string
  palette: {
    primary: string
    primaryDark: string
    primaryLight: string
    primaryTint: string
    bg: string
    loginBgFrom: string
    loginBgTo: string
  }
  semantic: Record<
    | 'accent'
    | 'updateBg'
    | 'circle'
    | 'circleDark'
    | 'circleTint'
    | 'milestone'
    | 'milestoneBg'
    | 'milestoneText'
    | 'milestoneDivider'
    | 'trip'
    | 'tripDark'
    | 'tripBg'
    | 'tripTint'
    | 'tripBorder',
    string
  >
  // True when the seed failed WCAG AA for white text and was darkened.
  adjusted: boolean
  shifted: BrandSemanticFamily[]
}

export interface AdminBranding {
  preset: string
  color: string | null
  name: string
  logoUrl: string | null
  faviconUrl: string | null
  presets: { id: string; color: string }[]
  derived: DerivedBrand
}

// A smaller, reusable audience inside one Group ("Grandparents", "Cousins").
// Circles narrow group membership; they never widen it, so every circle
// member is already a group member. Admin responses list every circle in the
// group regardless of the admin's own membership — that's management access,
// which deliberately does NOT extend to reading the circle's content.
export interface Circle {
  id: string
  groupId: string
  name: string
  description: string | null
  avatarUrl: string | null
  createdById: string | null
  createdAt: string
  memberCount: number
  // How many posts would be destroyed if this circle were deleted — the
  // number is shown before confirming, but the content itself stays
  // unreadable to an admin outside the circle.
  postCount: number
  members?: GroupMember[]
}

export interface Webhook {
  id: string
  groupId: string
  groupName: string
  // Host (and port) only; the full URL is write-only so a path token stays secret.
  urlHost: string
  events: string[]
  enabled: boolean
  consecutiveFailures: number
  // 'auto' = switched off after repeated failures.
  disabledReason: 'auto' | null
  createdAt: string
  updatedAt: string
  lastDelivery: { status: 'success' | 'failed'; httpStatus: number | null; at: string } | null
}

export interface WebhookDelivery {
  id: string
  deliveryId: string
  event: string
  attempt: number
  status: 'pending' | 'success' | 'failed'
  willRetry: boolean
  httpStatus: number | null
  durationMs: number | null
  errorCode: string | null
  payload: Record<string, unknown>
  createdAt: string
  nextAttemptAt: string | null
}
