import type { ServerThemes } from './themes'
import { api, getCurrentServerUrl } from './client'
import { getStorageAdapter, TOKEN_KEY } from './storage'
import { User, Group } from './types'

export interface LoginResponse {
  token: string
  user: User
}

export interface OidcConfig {
  enabled: boolean
  name: string
  authorizationEndpoint: string
  tokenEndpoint: string
  clientId: string
  scopes: string
  // True when the provider requires a client secret (e.g. Google) — the app
  // can't do the PKCE exchange itself in that case, and instead goes through
  // mobileCallbackUrl + POST /oidc/mobile-handoff. See utils/oidcLogin.ts.
  usesClientSecret: boolean
  mobileCallbackUrl?: string
  // Sign in with Apple needs no server-side configuration, so it's true on
  // every server that supports it at all — optional here so a client talking
  // to a server predating POST /auth/apple reads it as undefined and hides
  // the button rather than offering a login that would 404.
  appleSignInEnabled?: boolean
}

export async function fetchOidcConfig(): Promise<OidcConfig> {
  const response = await api.get<OidcConfig>('/auth/oidc-config')
  return response.data
}

export async function loginWithOidc(idToken: string, inviteToken?: string): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>('/auth/oidc', { idToken, inviteToken })
  return response.data
}

// Sign in with Apple. `fullName` is only available on the user's very first
// authorization for this app — Apple never discloses it again, so pass it
// through when present and omit it otherwise (the server keeps the name
// already on file).
// `binding` is how the app tied the token to this server (performAppleLogin
// in the mobile app, appleNonceFor on the server).
export async function loginWithApple(
  identityToken: string,
  fullName?: string,
  inviteToken?: string,
  binding?: { rawNonce: string; nonceHost: string }
): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>('/auth/apple', { identityToken, fullName, inviteToken, ...binding })
  return response.data
}

export async function exchangeOidcMobileHandoff(code: string): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>('/auth/oidc/mobile-handoff', { code })
  return response.data
}

// Server-mediated code exchange for providers that require a client secret
// (e.g. Google) — the backend holds the secret and does the exchange. Used
// by browser surfaces (admin/web) after an Authorization Code + PKCE
// redirect; mobile uses the mobile-callback/mobile-handoff pair instead.
export async function exchangeOidcCode(
  code: string,
  redirectUri: string,
  codeVerifier: string,
  inviteToken?: string
): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>('/auth/oidc/exchange', {
    code,
    redirectUri,
    codeVerifier,
    inviteToken,
  })
  return response.data
}

export async function loginWithPassword(email: string, password: string, inviteToken?: string): Promise<LoginResponse> {
  const response = await api.post<LoginResponse>('/auth/login', { email, password, inviteToken })
  return response.data
}

export async function fetchMe(): Promise<User & { groups: Group[] }> {
  const response = await api.get('/auth/me')
  return response.data
}

export interface NotificationPrefs {
  emailOnNewPost?: boolean
  emailOnNewComment?: boolean
  emailOnNewLike?: boolean
  pushOnNewPost?: boolean
  pushOnNewComment?: boolean
  pushOnNewLike?: boolean
  pushOnChitchat?: boolean
  pushOnStory?: boolean
  pushOnGiftList?: boolean
}

export interface UpdateMeBody extends NotificationPrefs {
  name?: string
  email?: string
  avatarUrl?: string | null
  // A theme id the server currently offers, or null for the server default
  // (feature `uiThemes`).
  uiTheme?: string | null
}

export async function updateMe(data: UpdateMeBody): Promise<User> {
  const response = await api.patch('/auth/me', data)
  return response.data
}

export async function fetchNotificationConfig(): Promise<{ pushEnabled: boolean; emailEnabled: boolean }> {
  const response = await api.get('/auth/notification-config')
  return response.data
}

// minAppVersion/appStoreUrl/playStoreUrl are optional so a client talking to
// an older server (that only ever returned `version`) still parses the
// response — see compareVersions() in ./version for how mobile is meant to
// use minAppVersion to gate a blocking "update required" screen.
export interface ServerInfo {
  version: string
  minAppVersion?: string
  appStoreUrl?: string | null
  playStoreUrl?: string | null
  readOnly?: boolean
  // Per-family branding (issue #164). `null` on an unbranded server, absent
  // on a server that predates the feature — treat both as "today's look".
  branding?: Branding | null
  // Named capabilities (issue #380), absent on servers up to 0.8.7. Plain
  // strings: a newer server may list ids this client doesn't know. Check
  // with serverFeatureSupport()/serverSupports() (./features) rather than
  // reading it directly.
  features?: string[]
  // Admin-configured upload limits (issue #436, feature `configurableLimits`),
  // absent on older servers. Read via resolveServerLimits().
  limits?: ServerLimits
  // Admin policy for 1:1 direct messages, absent on servers that predate it.
  // Read via resolveDirectMessagePolicy().
  directMessages?: DirectMessagePolicy
  // Offered themes and the server default (issue #542, feature `uiThemes`),
  // absent on older servers. Read via resolveUiTheme() (./themes).
  themes?: ServerThemes
}

export interface DirectMessagePolicy {
  // Direct messages exist at all on this server (family chat is separate).
  enabled: boolean
  // Whether the web app offers them. A UX choice, not access control: the
  // web can't hold E2E keys, so an admin may keep DMs to the mobile app.
  web: boolean
  // Whether new messages may be end-to-end encrypted. Off means the
  // administrator can read new messages; clients must say so in every DM.
  encryption: boolean
}

export interface ServerLimits {
  // Max photos/videos in one post, comment, album contribution or check-in.
  maxAttachments: number
  // Longest video clients should accept (enforced client-side only).
  maxVideoDurationSeconds: number
  // Largest single file POST /api/uploads accepts.
  maxUploadSizeMb: number
}

// The server's defaults — and what a server without `limits` enforces in
// practice for attachments (10 on comments/albums/check-ins; posts allowed
// 20 there, but 10 is the safe cap) and uploads (200 MB).
const DEFAULT_LIMITS: ServerLimits = { maxAttachments: 10, maxVideoDurationSeconds: 120, maxUploadSizeMb: 200 }

export function resolveServerLimits(serverInfo: ServerInfo | null | undefined): ServerLimits {
  return { ...DEFAULT_LIMITS, ...serverInfo?.limits }
}

/**
 * The server's direct-message policy. A server without the field predates
 * the settings: DMs and encryption then follow its advertised features, and
 * web shows DMs whenever the server has them.
 */
export function resolveDirectMessagePolicy(serverInfo: ServerInfo | null | undefined): DirectMessagePolicy {
  if (serverInfo?.directMessages) return serverInfo.directMessages
  const features = serverInfo?.features ?? []
  const enabled = features.includes('directMessages')
  return { enabled, web: enabled, encryption: enabled && features.includes('e2eDirectMessages') }
}

// The family's derived palette — computed server-side (one implementation
// for every client), applied as-is: web overrides its CSS custom properties,
// mobile its `colors` constants.
export interface BrandPalette {
  primary: string
  primaryDark: string
  primaryLight: string
  primaryTint: string
  bg: string
  // Login screen background: a gradient between these two (equal = flat).
  loginBgFrom: string
  loginBgTo: string
}

// Post-type colors, shifted to an alternate hue when the brand would collide
// with them (so a circle post never looks like a normal family post).
export interface BrandSemantic {
  accent: string
  updateBg: string
  circle: string
  circleDark: string
  circleTint: string
  milestone: string
  milestoneBg: string
  milestoneText: string
  milestoneDivider: string
  trip: string
  tripDark: string
  tripBg: string
  tripTint: string
  tripBorder: string
}

export interface Branding {
  // The family's name ("The Janssens"), or null to keep "Famlin".
  name: string | null
  // Public, server-relative paths (/branding/...) — resolve with
  // getBrandingAssetUrl(). Content-addressed, so safe to cache forever.
  logoUrl: string | null
  faviconUrl: string | null
  palette: BrandPalette
  semantic: BrandSemantic
  // Changes whenever anything above changes.
  hash: string
}

// Absolute URL for a branding asset path, for clients (mobile) that don't
// share the server's origin. Branding assets are public — no media token.
export function getBrandingAssetUrl(path: string, serverUrl = getCurrentServerUrl()): string {
  return serverUrl ? `${serverUrl.replace(/\/+$/, '')}${path}` : path
}

export async function fetchServerInfo(): Promise<ServerInfo> {
  const response = await api.get('/auth/server-info')
  return response.data
}

// Permanently deletes the logged-in user's own account and everything it
// cascades to (posts, comments, reactions, favorites, chat messages,
// notifications). There is no restore — callers must confirm first.
export async function deleteAccount(): Promise<void> {
  // requires-feature: accountDeletion
  await api.delete('/auth/me')
}

// Self-service data export (GET /api/auth/me/export): a zip of everything
// the caller can see in their groups — other members' posts included — plus
// the photos/videos it references. Can be large, so no request timeout.
// Browser callers (web) take the Blob and save it; mobile streams straight
// to disk instead via getMyExportRequest(), since holding a whole family's
// media in JS memory would not survive on a phone.
export async function downloadMyExport(): Promise<Blob> {
  // requires-feature: memberExport
  const response = await api.get<Blob>('/auth/me/export', { responseType: 'blob', timeout: 0 })
  return response.data
}

// The absolute URL + auth header for the export, for a native downloader
// that writes to a file rather than going through axios.
export async function getMyExportRequest(): Promise<{ url: string; headers: Record<string, string> }> {
  const serverUrl = getCurrentServerUrl()
  if (!serverUrl) throw new Error('No server URL configured')
  const token = await getStorageAdapter().getItem(TOKEN_KEY)
  // requires-feature: memberExport
  return {
    url: `${serverUrl}/api/auth/me/export`,
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  }
}

export async function changePassword(currentPassword: string, newPassword: string): Promise<void> {
  await api.post('/auth/change-password', { currentPassword, newPassword })
}
