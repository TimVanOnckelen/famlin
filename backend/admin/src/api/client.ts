import type { AdminNavLink } from '../lib/navLinks'
import i18n from '../i18n'
import { themeScreenshotPath } from '../lib/themes'
import type { ThemeAuthor, ThemeSummary } from '@famlin/api-client'
import {
  User,
  Group,
  GroupMember,
  ServerSettings,
  OidcConfig,
  DashboardStats,
  ModerationPost,
  ModerationComment,
  ModerationStory,
  Invite,
  MediaAlbumSummary,
  MediaAlbumLink,
  MediaMirrorOverview,
  IntegrationsOverview,
  IntegrationSummary,
  IntegrationFamily,
  IntegrationId,
  IntegrationState,
  MediaMirrorAlbumChoice,
  MediaProviderId,
  NewAssetMode,
  MediaPerson,
  MediaPersonLink,
  ServerInfo,
  PostTypeInfo,
  PostPushResendResult,
  PushDeliveryLog,
  Circle,
  AdminBranding,
  DerivedBrand,
  SystemStatus,
  IntegrationStatus,
  ActiveAlert,
  UpdateNotice,
  DiskUsage,
  JobStatus,
  AdminDevice,
  DeviceSummary,
  DiagnosticReport,
  Webhook,
  WebhookDelivery,
} from '../types'

export type {
  User,
  Group,
  GroupMember,
  ServerSettings,
  OidcConfig,
  DashboardStats,
  ModerationPost,
  ModerationComment,
  ModerationStory,
  Invite,
  MediaAlbumSummary,
  MediaAlbumLink,
  MediaMirrorOverview,
  IntegrationsOverview,
  IntegrationSummary,
  IntegrationFamily,
  IntegrationId,
  IntegrationState,
  MediaMirrorAlbumChoice,
  MediaProviderId,
  NewAssetMode,
  MediaPerson,
  MediaPersonLink,
  ServerInfo,
  PostTypeInfo,
  PostPushResendResult,
  PushDeliveryLog,
  Circle,
  AdminBranding,
  DerivedBrand,
  SystemStatus,
  IntegrationStatus,
  ActiveAlert,
  DiskUsage,
  JobStatus,
  AdminDevice,
  DeviceSummary,
  DiagnosticReport,
  Webhook,
  WebhookDelivery,
}

export interface SetupAdmin {
  email: string
  name: string
  password: string
}

// A session is only issued when account fields were sent; otherwise everyone
// signs in with their restored account.
export interface RestoreResult {
  restored: true
  token?: string
  user?: User
  counts?: Record<string, number>
}

export interface VolumeBackup {
  name: string
  type: 'archive' | 'dump'
  size: number
  createdAt: string
  serverVersion: string | null
  mediaLocation: 'archive' | 'storage' | 'mirror' | null
  credentials: boolean
  // Taken automatically right before a restore.
  safety?: boolean
  valid: boolean
  // Age-encrypted: `keyId` is the public key (age1…) it needs,
  // `keyAvailable` whether this server holds it (else the restore needs the
  // emergency kit).
  encrypted?: boolean
  keyId?: string | null
  keyAvailable?: boolean
}

export interface BackupKey {
  id: string
  createdAt: string
}

export interface BackupEncryption {
  enabled: boolean
  currentKey: BackupKey | null
  // Generated, but its kit not yet confirmed saved: not used for backups yet.
  pendingKey: BackupKey | null
  keys: BackupKey[]
}

export interface RestoreStatus {
  running: boolean
  file: string | null
  startedAt: string | null
  finishedAt: string | null
  ok: boolean | null
  error: string | null
  safetyBackup: string | null
}

export interface BackupsOverview {
  backups: VolumeBackup[]
  backupRunning: boolean
  restore: RestoreStatus
  // What to type to confirm a restore: the family's name.
  confirmName: string
  encryption: BackupEncryption
}

// GET/PUT /api/admin/nav-links (backend services/navLinks.ts).
export type { AdminNavLink }

// GET/PUT /api/admin/themes (backend services/themes.ts adminThemes()).
export interface AdminThemes {
  available: ThemeSummary[]
  offered: string[]
  default: string
}

// Theme catalogs (GitHub releases, `/api/admin/theme-catalogs`). The token is
// write-only: the API only ever says whether one is saved.
export interface CatalogTheme {
  id: string
  version: string
  name: Record<string, string>
  description: Record<string, string>
  tags: string[]
  style: string
  hasDark: boolean
  // Who made it, when the catalog entry says (name is plain text).
  author?: ThemeAuthor
  installedVersion: string | null
  availableVersion: string | null
  // Author-supplied previews the server stored (`n` indexes the image route).
  screenshots: { n: number; alt: Record<string, string> }[]
}

export interface AdminThemeCatalog {
  id: string
  owner: string
  repo: string
  tokenSet: boolean
  lastCheckedAt: string | null
  // An error code (`catalogNotFound`, ...), never a message.
  lastError: string | null
  latestRelease: string | null
  themes: CatalogTheme[]
}

export class ApiError extends Error {
  // Machine-readable error code, when the backend sends one (e.g. a media
  // source's `not_configured`/`unreachable`/`unauthorized` — see
  // MediaProviderError in backend/src/services/media/types.ts) — lets callers
  // branch on the failure reason instead of only having a translated message
  // to show.
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public missingMedia?: string[]
  ) {
    super(message)
  }
}

export interface Page<T> {
  items: T[]
  nextCursor: string | null
}

export interface ContentFilterParams {
  groupId?: string
  authorId?: string
  q?: string
  cursor?: string
}

function contentQueryString(params: ContentFilterParams) {
  const query = new URLSearchParams()
  if (params.groupId) query.set('groupId', params.groupId)
  if (params.authorId) query.set('authorId', params.authorId)
  if (params.q) query.set('q', params.q)
  if (params.cursor) query.set('cursor', params.cursor)
  return query.toString()
}

// Backend error messages are translated from Accept-Language — send the
// admin UI's own language rather than the browser's, which ignores the
// in-app language picker.
function currentLanguage(): string {
  return i18n.resolvedLanguage ?? i18n.language
}

function getToken() {
  return localStorage.getItem('famlin_admin_token')
}

// A fetch with the admin's language and token that throws ApiError on a
// non-2xx response; request() parses the JSON body on top of it.
async function send(path: string, options?: { method?: string; body?: unknown }): Promise<Response> {
  const headers: Record<string, string> = { 'Accept-Language': currentLanguage() }

  // Only set Content-Type when there's an actual body to send — Fastify's
  // default JSON body parser rejects an empty body when this header is
  // present (a POST with no body, e.g. retriggerPostPush below).
  if (options?.body !== undefined) {
    headers['Content-Type'] = 'application/json'
  }

  const token = getToken()
  if (token) {
    headers['Authorization'] = `Bearer ${token}`
  }

  const res = await fetch(path, {
    method: options?.method || 'GET',
    headers,
    body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
  })

  if (!res.ok) {
    const data = await res.json().catch(() => ({ error: i18n.t('common.error') }))
    throw new ApiError(
      res.status,
      data.error || `HTTP ${res.status}`,
      data.code,
      Array.isArray(data.missingMedia) ? data.missingMedia.filter((key: unknown) => typeof key === 'string') : undefined
    )
  }
  return res
}

async function request<T>(path: string, options?: { method?: string; body?: unknown }): Promise<T> {
  return (await send(path, options)).json()
}

// Hands a URL to the browser's own download handling.
function triggerDownload(href: string, filename = '') {
  const link = document.createElement('a')
  link.href = href
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
}

export interface StorageLocationStatus {
  driver: 'local' | 's3'
  directory?: string
  bucket?: string
  prefix?: string
  endpoint?: string
  region?: string
  forcePathStyle?: boolean
  fingerprint: string
  available: boolean
  files: number | null
  bytes: number | null
}
export interface StorageStatus {
  usingFallback: boolean
  primary: StorageLocationStatus
  fallback: StorageLocationStatus | null
  migration: { status: string; error: string | null } | null
  progress: { status: string; files: number; bytes: number }[]
  errors: { key: string; status: string; error: string | null }[]
}

export const api = {
  getStorage: () => request<StorageStatus>('/api/admin/storage'),
  migrateStorage: () => request('/api/admin/storage/migration', { method: 'POST' }),
  cleanupStorage: (confirmSource: string) =>
    request('/api/admin/storage/cleanup', { method: 'POST', body: { confirmSource } }),
  getSetupStatus: () => request<{ needsSetup: boolean }>('/api/auth/setup-status'),

  setup: (data: { email: string; name: string; password: string }) =>
    request<{ token: string; user: User }>('/api/auth/setup', {
      method: 'POST',
      body: data,
    }),

  // Multipart rather than JSON, so it can't go through request(): the
  // browser must set the multipart Content-Type (with its boundary) itself.
  // `admin` is only needed for an older export without accounts' passwords
  // (the server answers ApiError code 'restoreAdminRequired' without it).
  // `key`: an encrypted backup's emergency kit, or an encrypted export's
  // passphrase (the server answers code 'backupKeyRequired' without it).
  restoreBackup: async (archive: File, admin?: SetupAdmin, key?: string) => {
    const form = new FormData()
    if (key) form.append('key', key)
    if (admin) {
      form.append('email', admin.email)
      form.append('name', admin.name)
      form.append('password', admin.password)
    }
    // Fields before the file, so the server has them without buffering it.
    form.append('archive', archive)

    const res = await fetch('/api/auth/setup/restore', {
      method: 'POST',
      body: form,
      headers: { 'Accept-Language': currentLanguage() },
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: i18n.t('common.error') }))
      throw new ApiError(
        res.status,
        body.error || `HTTP ${res.status}`,
        body.code,
        Array.isArray(body.missingMedia)
          ? body.missingMedia.filter((key: unknown) => typeof key === 'string')
          : undefined
      )
    }
    return res.json() as Promise<RestoreResult>
  },

  // Every backup already in the server's backups volume: Famlin backup zips
  // and legacy pg_dump files.
  listSetupBackups: () => request<VolumeBackup[]>('/api/auth/setup/backups'),

  restoreVolumeBackup: (file: string, admin?: SetupAdmin, key?: string) =>
    request<RestoreResult>('/api/auth/setup/restore-backup', {
      method: 'POST',
      body: { file, admin, key },
    }),

  getOidcConfig: () => request<OidcConfig>('/api/auth/oidc-config'),

  loginWithOidc: (idToken: string) =>
    request<{ token: string; user: User }>('/api/auth/oidc', {
      method: 'POST',
      body: { idToken },
    }),

  exchangeOidcCode: (code: string, redirectUri: string, codeVerifier: string) =>
    request<{ token: string; user: User }>('/api/auth/oidc/exchange', {
      method: 'POST',
      body: { code, redirectUri, codeVerifier },
    }),

  // `totpCode`: the second step of an account with two-step verification.
  // Without it such an account is refused with `code: 'twoFactorRequired'`.
  loginWithPassword: (email: string, password: string, totpCode?: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: { email, password, ...(totpCode ? { totpCode } : {}) },
    }),

  getMe: () => request<User>('/api/auth/me'),

  getStats: () => request<DashboardStats>('/api/admin/stats'),

  getDevices: (params: { cursor?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.cursor) query.set('cursor', params.cursor)
    const qs = query.toString()
    return request<{ summary: DeviceSummary } & Page<AdminDevice>>(`/api/admin/devices${qs ? `?${qs}` : ''}`)
  },

  deleteDevice: (id: string) => request<void>(`/api/admin/devices/${id}`, { method: 'DELETE' }),

  getDiagnosticReports: (params: { cursor?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.cursor) query.set('cursor', params.cursor)
    const qs = query.toString()
    return request<{ retentionDays: number } & Page<DiagnosticReport>>(`/api/admin/diagnostics${qs ? `?${qs}` : ''}`)
  },

  deleteDiagnosticReport: (id: string) => request<void>(`/api/admin/diagnostics/${id}`, { method: 'DELETE' }),

  // Public endpoint (no auth required) — used by the dashboard's
  // update-available notice.
  getServerInfo: () => request<ServerInfo>('/api/auth/server-info'),

  getUsers: (params: { cursor?: string; q?: string; groupId?: string; isAdmin?: boolean } = {}) => {
    const query = new URLSearchParams()
    if (params.cursor) query.set('cursor', params.cursor)
    if (params.q) query.set('q', params.q)
    if (params.groupId) query.set('groupId', params.groupId)
    if (params.isAdmin) query.set('isAdmin', 'true')
    const qs = query.toString()
    return request<Page<User>>(`/api/admin/users${qs ? `?${qs}` : ''}`)
  },

  // Used by pickers (e.g. "add member to group") that need the full roster
  // rather than a single page — walks every page and concatenates.
  getAllUsers: async (): Promise<User[]> => {
    const all: User[] = []
    let cursor: string | undefined
    do {
      const page = await api.getUsers({ cursor })
      all.push(...page.items)
      cursor = page.nextCursor ?? undefined
    } while (cursor)
    return all
  },

  updateUser: (id: string, data: Partial<User>) =>
    request<User>(`/api/admin/users/${id}`, { method: 'PATCH', body: data }),

  deleteUser: (id: string) => request<void>(`/api/admin/users/${id}`, { method: 'DELETE' }),

  getGroups: () => request<Group[]>('/api/admin/groups'),

  createGroup: (data: {
    name: string
    description?: string
    allowedPostTypes?: string[]
    chitchatEnabled?: boolean
    storiesEnabled?: boolean
  }) => request<Group>('/api/admin/groups', { method: 'POST', body: data }),

  updateGroup: (
    id: string,
    data: {
      name: string
      description?: string
      allowedPostTypes?: string[]
      chitchatEnabled?: boolean
      storiesEnabled?: boolean
    }
  ) => request<Group>(`/api/admin/groups/${id}`, { method: 'PATCH', body: data }),

  // Registry of post types (e.g. UPDATE, MILESTONE, POLL) — used by the group
  // form's "Allowed post types" fieldset.
  getPostTypes: () => request<{ items: PostTypeInfo[] }>('/api/admin/post-types'),

  deleteGroup: (id: string) => request<void>(`/api/admin/groups/${id}`, { method: 'DELETE' }),

  getGroupMembers: (groupId: string) => request<GroupMember[]>(`/api/admin/groups/${groupId}/members`),

  addGroupMember: (groupId: string, userId: string) =>
    request<void>(`/api/admin/groups/${groupId}/members`, {
      method: 'POST',
      body: { userId },
    }),

  removeGroupMember: (groupId: string, userId: string) =>
    request<void>(`/api/admin/groups/${groupId}/members/${userId}`, {
      method: 'DELETE',
    }),

  setGroupMemberRole: (groupId: string, userId: string, role: GroupMember['role']) =>
    request<{ userId: string; role: GroupMember['role'] }>(`/api/admin/groups/${groupId}/members/${userId}/role`, {
      method: 'PUT',
      body: { role },
    }),

  // --- Family Circles -------------------------------------------------------
  // Management is admin-only, so these are the ONLY way to enumerate or edit
  // a group's circles: the member-facing API returns just the caller's own
  // circles, because a group member outside a circle must not learn it
  // exists. Note this is management access, not content access — circle posts
  // stay out of the moderation lists unless the admin is in the circle.

  getGroupCircles: (groupId: string) => request<Circle[]>(`/api/admin/groups/${groupId}/circles`),

  createCircle: (groupId: string, body: { name: string; description?: string | null; userIds?: string[] }) =>
    request<Circle>(`/api/admin/groups/${groupId}/circles`, { method: 'POST', body }),

  updateCircle: (circleId: string, body: { name?: string; description?: string | null }) =>
    request<Circle>(`/api/admin/circles/${circleId}`, { method: 'PATCH', body }),

  // Deleting a circle permanently deletes its posts. Without deleteContent
  // the server refuses a non-empty circle with a 409 carrying the post count,
  // which is what lets the UI say how much is about to be destroyed before
  // the admin confirms.
  deleteCircle: (circleId: string, deleteContent = false) =>
    request<{ success: boolean; deletedPostCount: number }>(
      `/api/admin/circles/${circleId}${deleteContent ? '?deleteContent=true' : ''}`,
      { method: 'DELETE' }
    ),

  addCircleMember: (circleId: string, userId: string) =>
    request<void>(`/api/admin/circles/${circleId}/members`, { method: 'POST', body: { userId } }),

  removeCircleMember: (circleId: string, userId: string) =>
    request<void>(`/api/admin/circles/${circleId}/members/${userId}`, { method: 'DELETE' }),

  getGroupInvites: (groupId: string) => request<Invite[]>(`/api/admin/groups/${groupId}/invites`),

  createGroupInvite: (groupId: string, data: { email?: string; expiresInDays?: number }) =>
    request<Invite>(`/api/admin/groups/${groupId}/invites`, { method: 'POST', body: data }),

  revokeInvite: (id: string) => request<void>(`/api/admin/invites/${id}`, { method: 'DELETE' }),

  getContentPosts: (params: ContentFilterParams = {}) => {
    const qs = contentQueryString(params)
    return request<Page<ModerationPost>>(`/api/admin/content/posts${qs ? `?${qs}` : ''}`)
  },

  getContentComments: (params: ContentFilterParams = {}) => {
    const qs = contentQueryString(params)
    return request<Page<ModerationComment>>(`/api/admin/content/comments${qs ? `?${qs}` : ''}`)
  },

  // Stories have no free-text search (they're photos), so `q` is ignored.
  getContentStories: (params: ContentFilterParams = {}) => {
    const qs = contentQueryString({ ...params, q: undefined })
    return request<Page<ModerationStory>>(`/api/admin/content/stories${qs ? `?${qs}` : ''}`)
  },

  deleteStory: (id: string) => request<void>(`/api/admin/content/stories/${id}`, { method: 'DELETE' }),

  // /uploads/* needs the bearer token, which an <img src> can't send — fetch
  // the thumbnail with it and hand back an object URL instead.
  fetchUploadObjectUrl: async (uploadPath: string): Promise<string | null> => {
    const token = getToken()
    const res = await fetch(uploadPath, { headers: token ? { Authorization: `Bearer ${token}` } : {} })
    if (!res.ok) return null
    return URL.createObjectURL(await res.blob())
  },

  // A catalog theme's screenshot is admin-only and needs the bearer token, so
  // it is fetched and handed back as an object URL (the caller revokes it).
  fetchThemeScreenshotObjectUrl: async (catalogId: string, themeId: string, n: number): Promise<string | null> => {
    const res = await fetch(themeScreenshotPath(catalogId, themeId, n), {
      headers: getToken() ? { Authorization: `Bearer ${getToken()}` } : {},
    })
    return res.ok ? URL.createObjectURL(await res.blob()) : null
  },

  deletePost: (id: string) => request<void>(`/api/posts/${id}`, { method: 'DELETE' }),

  // Admins may edit any post they can see (never a circle they aren't in) —
  // text only from here; the member-facing apps also edit photos.
  updatePostContent: (id: string, content: string) =>
    request<void>(`/api/posts/${id}`, { method: 'PATCH', body: { content } }),

  deleteComment: (id: string) => request<void>(`/api/comments/${id}`, { method: 'DELETE' }),

  retriggerPostPush: (id: string) =>
    request<PostPushResendResult>(`/api/admin/content/posts/${id}/retrigger-push`, { method: 'POST' }),

  getPushLog: (params: { postId?: string; cursor?: string } = {}) => {
    const query = new URLSearchParams()
    if (params.postId) query.set('postId', params.postId)
    if (params.cursor) query.set('cursor', params.cursor)
    const qs = query.toString()
    return request<Page<PushDeliveryLog>>(`/api/admin/push-log${qs ? `?${qs}` : ''}`)
  },

  getWebhooks: (groupId?: string) =>
    request<{ items: Webhook[] }>(`/api/admin/webhooks${groupId ? `?groupId=${encodeURIComponent(groupId)}` : ''}`),

  getWebhookEvents: () => request<{ items: string[] }>('/api/admin/webhooks/events'),

  // The secret is returned exactly once, on create and whenever it changes.
  createWebhook: (data: { groupId: string; url: string; events: string[]; enabled: boolean }) =>
    request<{ webhook: Webhook; secret: string }>('/api/admin/webhooks', { method: 'POST', body: data }),

  updateWebhook: (id: string, data: { url?: string; events?: string[]; enabled?: boolean }) =>
    request<{ webhook: Webhook; secret?: string }>(`/api/admin/webhooks/${id}`, { method: 'PATCH', body: data }),

  rotateWebhookSecret: (id: string) =>
    request<{ webhook: Webhook; secret: string }>(`/api/admin/webhooks/${id}/rotate-secret`, { method: 'POST' }),

  deleteWebhook: async (id: string) => {
    await send(`/api/admin/webhooks/${id}`, { method: 'DELETE' })
  },

  testWebhook: (id: string) => request<{ deliveryId: string }>(`/api/admin/webhooks/${id}/test`, { method: 'POST' }),

  getWebhookDeliveries: (id: string, params: { cursor?: string } = {}) =>
    request<Page<WebhookDelivery>>(
      `/api/admin/webhooks/${id}/deliveries${params.cursor ? `?cursor=${encodeURIComponent(params.cursor)}` : ''}`
    ),

  getSettings: () => request<ServerSettings>('/api/admin/settings'),

  getSystemStatus: () => request<SystemStatus>('/api/admin/status'),

  getIntegrations: (check = false) =>
    request<IntegrationsOverview>(`/api/admin/integrations${check ? '?check=1' : ''}`),

  getSystemAlerts: () => request<{ alerts: ActiveAlert[]; update: UpdateNotice | null }>('/api/admin/status/alerts'),

  runBackup: () => request<{ started: true }>('/api/admin/backups/run', { method: 'POST' }),

  getThemes: () => request<AdminThemes>('/api/admin/themes'),

  updateThemes: (data: { offered: string[]; default: string }) =>
    request<AdminThemes>('/api/admin/themes', { method: 'PUT', body: data }),

  getThemeCatalogs: () => request<{ items: AdminThemeCatalog[] }>('/api/admin/theme-catalogs'),

  addThemeCatalog: (data: { owner: string; repo: string; token?: string }) =>
    request<AdminThemeCatalog>('/api/admin/theme-catalogs', { method: 'POST', body: data }),

  updateThemeCatalog: (id: string, data: { owner?: string; repo?: string; token?: string | null }) =>
    request<AdminThemeCatalog>(`/api/admin/theme-catalogs/${id}`, { method: 'PATCH', body: data }),

  refreshThemeCatalog: (id: string) =>
    request<AdminThemeCatalog>(`/api/admin/theme-catalogs/${id}/refresh`, { method: 'POST' }),

  deleteThemeCatalog: async (id: string) => {
    await send(`/api/admin/theme-catalogs/${id}`, { method: 'DELETE' })
  },

  installTheme: async (data: { catalogId: string; themeId: string }) => {
    await send('/api/admin/installed-themes', { method: 'POST', body: data })
  },

  updateInstalledTheme: async (themeId: string) => {
    await send(`/api/admin/installed-themes/${encodeURIComponent(themeId)}/update`, { method: 'POST' })
  },

  removeInstalledTheme: async (themeId: string) => {
    await send(`/api/admin/installed-themes/${encodeURIComponent(themeId)}`, { method: 'DELETE' })
  },

  getNavLinks: () => request<{ links: AdminNavLink[] }>('/api/admin/nav-links'),

  updateNavLinks: (links: AdminNavLink[]) =>
    request<{ links: AdminNavLink[] }>('/api/admin/nav-links', { method: 'PUT', body: { links } }),

  getBranding: () => request<AdminBranding>('/api/admin/branding'),

  updateBranding: (data: { preset: string; color: string | null; name: string }) =>
    request<AdminBranding>('/api/admin/branding', { method: 'PUT', body: data }),

  previewBranding: (data: { preset: string; color: string | null }) =>
    request<DerivedBrand>('/api/admin/branding/preview', { method: 'POST', body: data }),

  // Multipart, so not through request() — see restoreBackup above.
  uploadBrandingLogo: async (file: File) => {
    const form = new FormData()
    form.append('file', file)
    const token = getToken()
    const res = await fetch('/api/admin/branding/logo', {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: form,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({ error: 'Unknown error' }))
      throw new ApiError(res.status, body.error || `HTTP ${res.status}`, body.code)
    }
    return res.json() as Promise<AdminBranding>
  },

  deleteBrandingLogo: () => request<AdminBranding>('/api/admin/branding/logo', { method: 'DELETE' }),

  updateSettings: (data: Partial<ServerSettings>) =>
    request<ServerSettings>('/api/admin/settings', { method: 'PATCH', body: data }),

  register: (data: { email: string; name: string; password: string; isAdmin?: boolean; groupIds?: string[] }) =>
    request<{ user: User }>('/api/auth/register', {
      method: 'POST',
      body: data,
    }),

  // Passkey sign-in, only while the admin has switched it on.
  getPasskeyConfig: () => request<{ enabled: boolean }>('/api/auth/passkeys/config'),
  startPasskeyLogin: () =>
    request<{ challengeId: string; options: unknown }>('/api/auth/passkeys/login/options', { method: 'POST' }),
  finishPasskeyLogin: (challengeId: string, response: unknown) =>
    request<{ token: string; user: User }>('/api/auth/passkeys/login/verify', {
      method: 'POST',
      body: { challengeId, response },
    }),
  // Removes every passkey of a member (a lost or stolen device).
  resetPasskeys: (userId: string) => request<void>(`/api/admin/users/${userId}/passkeys`, { method: 'DELETE' }),

  // Turns a member's two-step verification off (lost phone and recovery codes).
  resetTwoFactor: (userId: string) => request<void>(`/api/admin/users/${userId}/two-factor`, { method: 'DELETE' }),

  resetPassword: (userId: string, newPassword: string) =>
    request<void>(`/api/auth/reset-password/${userId}`, {
      method: 'POST',
      body: { newPassword },
    }),

  testImmichConnection: (serverUrl: string, apiKey: string) =>
    request<{ ok: true } | { ok: false; error: 'unreachable' | 'unauthorized' }>('/api/admin/immich/test', {
      method: 'POST',
      body: { serverUrl, apiKey },
    }),

  testImmichMirrorKey: (serverUrl: string, apiKey: string) =>
    request<{ ok: true; missingScopes: string[] | null } | { ok: false; error: 'unreachable' | 'unauthorized' }>(
      '/api/admin/immich/mirror-test',
      { method: 'POST', body: { serverUrl, apiKey } }
    ),

  getMediaMirror: (groupId: string) => request<MediaMirrorOverview>(`/api/admin/groups/${groupId}/media-mirror`),

  updateMediaMirror: (
    groupId: string,
    data: { enabled: boolean; album?: MediaMirrorAlbumChoice; mirrorSince?: string }
  ) => request<MediaMirrorOverview>(`/api/admin/groups/${groupId}/media-mirror`, { method: 'PUT', body: data }),

  syncMediaMirror: (groupId: string) =>
    request<{ started: boolean }>(`/api/admin/groups/${groupId}/media-mirror/sync`, { method: 'POST' }),

  testLocalMediaPath: (rootPath: string) =>
    request<{ ok: true } | { ok: false; error: 'not_found' | 'not_a_directory' }>('/api/admin/media/local/test', {
      method: 'POST',
      body: { rootPath },
    }),

  getMediaAlbums: (provider: MediaProviderId) => request<MediaAlbumSummary[]>(`/api/admin/media/${provider}/albums`),

  getGroupMediaAlbums: (groupId: string) => request<MediaAlbumLink[]>(`/api/admin/groups/${groupId}/media-albums`),

  linkMediaAlbum: (groupId: string, data: { provider: MediaProviderId; externalAlbumId: string; albumName: string }) =>
    request<MediaAlbumLink>(`/api/admin/groups/${groupId}/media-albums`, { method: 'POST', body: data }),

  unlinkMediaAlbum: (id: string) => request<void>(`/api/admin/media-albums/${id}`, { method: 'DELETE' }),

  updateMediaAlbumLink: (id: string, data: { newAssetMode: NewAssetMode }) =>
    request<MediaAlbumLink>(`/api/admin/media-albums/${id}`, { method: 'PATCH', body: data }),

  getMediaPeople: (provider: MediaProviderId) => request<MediaPerson[]>(`/api/admin/media/${provider}/people`),

  getMediaPersonLinks: () => request<MediaPersonLink[]>('/api/admin/media/people-links'),

  createMediaPersonLink: (data: {
    provider: MediaProviderId
    externalPersonId: string
    label: string
    userId?: string
  }) => request<MediaPersonLink>('/api/admin/media/people-links', { method: 'POST', body: data }),

  deleteMediaPersonLink: (id: string) => request<void>(`/api/admin/media/people-links/${id}`, { method: 'DELETE' }),

  // Not a JSON endpoint (returns a zip stream), so this bypasses request()
  // and does its own auth header + error handling instead.
  // A real browser navigation rather than fetch + blob, so the browser streams
  // a multi-GB zip straight to disk with its own progress UI. Navigation can't
  // send the Authorization header, hence the one-time download token.
  // The admin Backups page.
  getBackups: () => request<BackupsOverview>('/api/admin/backups'),

  // A plain navigation with a one-time token, like downloadExport.
  downloadBackup: async (file: string): Promise<void> => {
    const { token } = await request<{ token: string }>('/api/admin/export/token', { method: 'POST' })
    triggerDownload(
      `/api/admin/backups/${encodeURIComponent(file)}/download?downloadToken=${encodeURIComponent(token)}`
    )
  },

  deleteBackup: async (file: string): Promise<void> => {
    await send(`/api/admin/backups/${encodeURIComponent(file)}`, { method: 'DELETE' })
  },

  restoreBackupOnServer: (file: string, confirm: string, key?: string) =>
    request<{ started: true }>(`/api/admin/backups/${encodeURIComponent(file)}/restore`, {
      method: 'POST',
      body: { confirm, key },
    }),

  // Backup encryption: generate a (new, pending) key; turning encryption on
  // with the kit confirmed makes the pending key the one backups use.
  generateBackupKey: () =>
    request<{ encryption: BackupEncryption }>('/api/admin/backups/encryption/key', { method: 'POST' }),

  setBackupEncryption: (enabled: boolean, kitSaved = false) =>
    request<{ encryption: BackupEncryption }>('/api/admin/backups/encryption', {
      method: 'PUT',
      body: { enabled, kitSaved },
    }),

  // A small text file, so fetch + blob (with the Authorization header) rather
  // than a navigation with a download token: the kit never sits in a URL.
  downloadEmergencyKit: async (keyId?: string): Promise<void> => {
    const res = await send(`/api/admin/backups/encryption/kit${keyId ? `?key=${encodeURIComponent(keyId)}` : ''}`)
    const url = URL.createObjectURL(await res.blob())
    triggerDownload(url, 'famlin-emergency-kit.txt')
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  },

  // Public: the restore signs everyone out, the admin who started it too.
  getRestoreStatus: () => request<RestoreStatus>('/api/auth/restore-status'),

  // `passphrase`: encrypt the export with it (.zip.age). Sent with the token
  // request, never in the download URL.
  downloadExport: async (includeMedia = true, passphrase?: string): Promise<void> => {
    const { token } = await request<{ token: string }>('/api/admin/export/token', {
      method: 'POST',
      body: passphrase ? { passphrase } : undefined,
    })
    triggerDownload(
      `/api/admin/export?${new URLSearchParams({ includeMedia: String(includeMedia), downloadToken: token })}`
    )
  },
}
