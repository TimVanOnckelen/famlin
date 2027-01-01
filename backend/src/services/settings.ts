import { prisma } from '../db.js'
import { parseNavLinks, type NavLink } from './navLinks.js'
import { DEFAULT_LANGUAGE, SUPPORTED_LANGUAGES, SupportedLanguage } from '../i18n/index.js'
import { MAP_COORDINATE_SYSTEMS, MAP_PROVIDERS, type MapCoordinateSystem, type MapProvider } from './maps.js'
import { deletePersonalConnectionsForOtherServer } from './personalImmich/serverChange.js'

// The official pre-built apps — used as the default `playStoreUrl`/`appStoreUrl`
// for deployments that haven't configured one, so self-hosters get a working
// download link without having to build and distribute their own via EAS.
// A self-hoster shipping their own build overrides these with their own
// listing, or clears the field to hide the download button entirely.
const DEFAULT_PLAY_STORE_URL = 'https://play.google.com/store/apps/details?id=be.xeweb.famlin'
const DEFAULT_APP_STORE_URL = 'https://apps.apple.com/us/app/famlin/id6786783660'

// The bundle identifier of the official pre-built Famlin app (see
// mobile/app.config.js). Sign in with Apple identity tokens carry the signing
// app's bundle id as their audience, so this is the default value every
// deployment verifies against — a self-hoster shipping their own EAS build
// under a different bundle id adds theirs to the appleBundleIds setting.
const DEFAULT_APPLE_BUNDLE_ID = 'be.xeweb.famlin'

// The public ntfy server, used while the admin hasn't named their own. The
// ntfy channel itself stays off until an admin turns it on.
export const DEFAULT_NTFY_SERVER_URL = 'https://ntfy.sh'

export const BACKUP_SCHEDULES = ['daily', 'weekly'] as const
export type BackupSchedule = (typeof BACKUP_SCHEDULES)[number]

export interface ServerSettings {
  defaultLanguage: SupportedLanguage
  appStoreUrl: string
  playStoreUrl: string
  // The address members reach this server at (e.g. https://famlin.example.com).
  // Origins are otherwise derived per request (request.host), but
  // notification emails are sent from a subscriber/job with no request, so
  // links in them need this. '' = not configured: emails carry no link.
  publicUrl: string
  allowedEmails: string[]
  oidcName: string
  oidcIssuer: string
  oidcClientId: string
  oidcClientSecret: string
  oidcScopes: string
  appleBundleIds: string
  smtpHost: string
  smtpPort: number
  smtpUser: string
  smtpPass: string
  smtpFrom: string
  pushNotificationsEnabled: boolean
  emailNotificationsEnabled: boolean
  // ntfy (services/notificationChannels/ntfy.ts): an alternative to Expo push
  // for self-hosters. Off by default; members subscribe with their own topic
  // on this one server. The access token is only needed for a server that
  // requires authentication to publish.
  ntfyEnabled: boolean
  ntfyServerUrl: string
  ntfyAccessToken: string
  immichServerUrl: string
  immichApiKey: string
  // Optional second Immich key with write scopes, used only by the upload
  // mirror (services/mediaMirror.ts). Kept apart so the read key above can
  // stay read-only.
  immichMirrorApiKey: string
  // Members may connect their own Immich account (issue #660).
  immichPersonalEnabled: boolean
  // ...and may do so through Immich's own SSO login instead of an API key.
  immichPersonalSsoEnabled: boolean
  localMediaPath: string
  // AI assistants may connect over MCP (routes/mcp.ts, issue #665).
  mcpEnabled: boolean
  // ...and may then also comment, react, vote, answer events and post.
  mcpWriteEnabled: boolean
  // Passkey sign-in (services/passkeys.ts). Off by default: it only works
  // over HTTPS on one fixed address, so it needs `publicUrl`.
  passkeysEnabled: boolean
  // Daily GitHub release check behind the admin "update available" notice
  // (services/updateCheck.ts). Nothing about the instance is sent.
  updateCheckEnabled: boolean
  // Scheduled backups (services/backup/) — opt-in, off by default.
  backupIncludeMedia: boolean
  backupEnabled: boolean
  backupSchedule: BackupSchedule
  // Server-local hour (0–23) the backup runs at; weekly backups run Sundays.
  backupHour: number
  // How many backups (zips, and dumps until v1.0.0) to keep.
  backupRetention: number
  // Upload limits (issue #436), exposed to clients on /api/auth/server-info.
  // maxAttachments caps every photo/video list (post, comment, album
  // contribution, trip check-in); maxVideoDurationSeconds is enforced by the
  // clients only; maxUploadSizeMb caps each file in POST /api/uploads.
  maxAttachments: number
  maxVideoDurationSeconds: number
  maxUploadSizeMb: number
  // Per-family branding (services/branding/). Deliberately not writable via
  // PATCH /api/admin/settings — only the validated /api/admin/branding routes
  // set these.
  brandPreset: string
  brandColor: string
  brandName: string
  // Content hash of the current logo renditions (uploadsDir/branding/), or ''.
  brandLogo: string
  // Opt-in member themes (issue #542, services/themes.ts). Written only by
  // PUT /api/admin/themes, never the generic settings PATCH. [] = every
  // built-in theme is offered; '' default = famlin. Read through
  // getThemeConfig(), which drops unknown ids and always offers famlin.
  themesOffered: string[]
  themeDefault: string
  // Admin-configured navigation links to the family's other services
  // (issue #582, services/navLinks.ts). Stored as JSON; written only by
  // PUT /api/admin/nav-links, never the generic settings PATCH.
  navLinks: NavLink[]
  // Location maps (services/maps.ts). 'openstreetmap' (default) uses OSM's
  // public tile and Nominatim servers, 'custom' the tile server (and optional
  // Nominatim-compatible geocoder) below, 'off' shows no maps at all.
  mapProvider: MapProvider
  mapTileUrl: string
  mapAttribution: string
  mapGeocodingUrl: string
  // Coordinate system of a custom tile server / geocoder (only effective
  // while mapProvider is 'custom'): 'wgs84' (default), 'gcj02' (GCJ-02, AMap/Tencent) or
  // 'bd09' (BD-09, Baidu). Posts are always stored as WGS-84.
  mapTileCoordinateSystem: MapCoordinateSystem
  mapGeocodingCoordinateSystem: MapCoordinateSystem
}

// Allowed range and default of each upload limit. maxAttachments never goes
// below 10, the cap installed apps were built with, so they never hit a 400.
// The admin PATCH schema (types.ts) mirrors these ranges.
const LIMIT_RANGES = {
  maxAttachments: { min: 10, max: 50, fallback: 10 },
  maxVideoDurationSeconds: { min: 10, max: 1800, fallback: 120 },
  maxUploadSizeMb: { min: 10, max: 2048, fallback: 200 },
} as const

const SETTING_KEYS: (keyof ServerSettings)[] = [
  'defaultLanguage',
  'appStoreUrl',
  'playStoreUrl',
  'publicUrl',
  'allowedEmails',
  'oidcName',
  'oidcIssuer',
  'oidcClientId',
  'oidcClientSecret',
  'oidcScopes',
  'appleBundleIds',
  'smtpHost',
  'smtpPort',
  'smtpUser',
  'smtpPass',
  'smtpFrom',
  'pushNotificationsEnabled',
  'emailNotificationsEnabled',
  'ntfyEnabled',
  'ntfyServerUrl',
  'ntfyAccessToken',
  'immichServerUrl',
  'immichApiKey',
  'immichMirrorApiKey',
  'immichPersonalEnabled',
  'immichPersonalSsoEnabled',
  'localMediaPath',
  'mcpEnabled',
  'mcpWriteEnabled',
  'passkeysEnabled',
  'updateCheckEnabled',
  'backupIncludeMedia',
  'backupEnabled',
  'backupSchedule',
  'backupHour',
  'backupRetention',
  'maxAttachments',
  'maxVideoDurationSeconds',
  'maxUploadSizeMb',
  'brandPreset',
  'brandColor',
  'brandName',
  'brandLogo',
  'themesOffered',
  'themeDefault',
  'navLinks',
  'mapProvider',
  'mapTileUrl',
  'mapAttribution',
  'mapGeocodingUrl',
  'mapTileCoordinateSystem',
  'mapGeocodingCoordinateSystem',
]

function serializeValue(key: keyof ServerSettings, value: unknown): string {
  if (key === 'navLinks') return JSON.stringify(value ?? [])
  if (key === 'themesOffered') {
    return Array.isArray(value) ? value.map((v) => String(v).trim()).join(',') : String(value ?? '')
  }
  if (key === 'allowedEmails') {
    // Normalize casing on write so a later case-sensitive comparison in
    // isEmailAllowed() can't miss an entry the admin typed with different
    // capitalization than the OIDC/login email arrives in.
    return Array.isArray(value) ? value.map((v) => String(v).toLowerCase().trim()).join(',') : String(value)
  }
  if (key === 'publicUrl' || key === 'ntfyServerUrl') {
    return String(value ?? '')
      .trim()
      .replace(/\/+$/, '')
  }
  return String(value ?? '')
}

function parseValue<K extends keyof ServerSettings>(key: K, value: string): ServerSettings[K]
function parseValue(key: keyof ServerSettings, value: string): ServerSettings[keyof ServerSettings] {
  if (key === 'allowedEmails' || key === 'themesOffered') {
    return value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
  }
  if (key === 'publicUrl' || key === 'ntfyServerUrl') {
    return value.trim().replace(/\/+$/, '')
  }
  if (key === 'navLinks') return parseNavLinks(value)
  if (key === 'smtpPort') {
    const n = parseInt(value, 10)
    return isNaN(n) ? 587 : n
  }
  if (key === 'pushNotificationsEnabled' || key === 'emailNotificationsEnabled' || key === 'updateCheckEnabled') {
    return value !== 'false'
  }
  if (
    key === 'backupEnabled' ||
    key === 'backupIncludeMedia' ||
    key === 'ntfyEnabled' ||
    key === 'immichPersonalEnabled' ||
    key === 'immichPersonalSsoEnabled' ||
    key === 'mcpEnabled' ||
    key === 'mcpWriteEnabled' ||
    key === 'passkeysEnabled'
  ) {
    return value === 'true'
  }
  if (key === 'backupSchedule') {
    return BACKUP_SCHEDULES.includes(value as BackupSchedule) ? value : 'daily'
  }
  if (key === 'backupHour') {
    const n = parseInt(value, 10)
    return isNaN(n) || n < 0 || n > 23 ? 3 : n
  }
  if (key === 'backupRetention') {
    const n = parseInt(value, 10)
    return isNaN(n) || n < 1 ? 7 : n
  }
  if (key === 'maxAttachments' || key === 'maxVideoDurationSeconds' || key === 'maxUploadSizeMb') {
    const { min, max, fallback } = LIMIT_RANGES[key]
    const n = parseInt(value, 10)
    return isNaN(n) || n < min || n > max ? fallback : n
  }
  if (key === 'mapProvider') {
    return MAP_PROVIDERS.includes(value as MapProvider) ? value : 'openstreetmap'
  }
  if (key === 'mapTileCoordinateSystem' || key === 'mapGeocodingCoordinateSystem') {
    return MAP_COORDINATE_SYSTEMS.includes(value as MapCoordinateSystem) ? value : 'wgs84'
  }
  if (key === 'mapTileUrl' || key === 'mapAttribution' || key === 'mapGeocodingUrl') {
    return value.trim()
  }
  if (key === 'defaultLanguage') {
    return SUPPORTED_LANGUAGES.includes(value as SupportedLanguage) ? value : DEFAULT_LANGUAGE
  }
  return value
}

// Settings are read on nearly every request (auth, notifications, i18n
// fallback, invite pages, ...) but change rarely — cache briefly so a burst
// of activity doesn't turn into a `Setting` table read per request. Cleared
// eagerly by updateSettings() so admin changes still take effect immediately.
let settingsCache: { value: ServerSettings; expiresAt: number } | null = null
const SETTINGS_CACHE_TTL_MS = 10_000

async function loadAllSettings(): Promise<ServerSettings> {
  const rows = await prisma.setting.findMany()
  const map = new Map(rows.map((r) => [r.key, r.value]))

  return {
    defaultLanguage: parseValue('defaultLanguage', map.get('defaultLanguage') || DEFAULT_LANGUAGE),
    // Both store URLs distinguish "never configured" (fall back to the official
    // listing) from an admin explicitly clearing the field to hide the download
    // button — the latter must stay blank, so these can't use the `|| ''`
    // pattern the other optional fields use.
    appStoreUrl: parseValue('appStoreUrl', map.has('appStoreUrl') ? map.get('appStoreUrl')! : DEFAULT_APP_STORE_URL),
    playStoreUrl: parseValue(
      'playStoreUrl',
      map.has('playStoreUrl') ? map.get('playStoreUrl')! : DEFAULT_PLAY_STORE_URL
    ),
    publicUrl: parseValue('publicUrl', map.get('publicUrl') || ''),
    allowedEmails: parseValue('allowedEmails', map.get('allowedEmails') || ''),
    oidcName: parseValue('oidcName', map.get('oidcName') || 'SSO'),
    oidcIssuer: parseValue('oidcIssuer', map.get('oidcIssuer') || ''),
    oidcClientId: parseValue('oidcClientId', map.get('oidcClientId') || ''),
    oidcClientSecret: parseValue('oidcClientSecret', map.get('oidcClientSecret') || ''),
    oidcScopes: parseValue('oidcScopes', map.get('oidcScopes') || 'openid email profile'),
    appleBundleIds: parseValue('appleBundleIds', map.get('appleBundleIds') || ''),
    smtpHost: parseValue('smtpHost', map.get('smtpHost') || ''),
    smtpPort: parseValue('smtpPort', map.get('smtpPort') || '587'),
    smtpUser: parseValue('smtpUser', map.get('smtpUser') || ''),
    smtpPass: parseValue('smtpPass', map.get('smtpPass') || ''),
    smtpFrom: parseValue('smtpFrom', map.get('smtpFrom') || ''),
    pushNotificationsEnabled: parseValue('pushNotificationsEnabled', map.get('pushNotificationsEnabled') ?? 'true'),
    emailNotificationsEnabled: parseValue('emailNotificationsEnabled', map.get('emailNotificationsEnabled') ?? 'true'),
    ntfyEnabled: parseValue('ntfyEnabled', map.get('ntfyEnabled') || 'false'),
    ntfyServerUrl: parseValue('ntfyServerUrl', map.get('ntfyServerUrl') || DEFAULT_NTFY_SERVER_URL),
    ntfyAccessToken: parseValue('ntfyAccessToken', map.get('ntfyAccessToken') || ''),
    immichServerUrl: parseValue('immichServerUrl', map.get('immichServerUrl') || ''),
    immichApiKey: parseValue('immichApiKey', map.get('immichApiKey') || ''),
    immichMirrorApiKey: parseValue('immichMirrorApiKey', map.get('immichMirrorApiKey') || ''),
    immichPersonalEnabled: parseValue('immichPersonalEnabled', map.get('immichPersonalEnabled') || 'false'),
    immichPersonalSsoEnabled: parseValue('immichPersonalSsoEnabled', map.get('immichPersonalSsoEnabled') || 'false'),
    localMediaPath: parseValue('localMediaPath', map.get('localMediaPath') || ''),
    mcpEnabled: parseValue('mcpEnabled', map.get('mcpEnabled') || 'false'),
    mcpWriteEnabled: parseValue('mcpWriteEnabled', map.get('mcpWriteEnabled') || 'false'),
    passkeysEnabled: parseValue('passkeysEnabled', map.get('passkeysEnabled') || 'false'),
    updateCheckEnabled: parseValue('updateCheckEnabled', map.get('updateCheckEnabled') ?? 'true'),
    backupIncludeMedia: parseValue('backupIncludeMedia', map.get('backupIncludeMedia') ?? 'true'),
    backupEnabled: parseValue('backupEnabled', map.get('backupEnabled') || 'false'),
    backupSchedule: parseValue('backupSchedule', map.get('backupSchedule') || 'daily'),
    backupHour: parseValue('backupHour', map.get('backupHour') || '3'),
    backupRetention: parseValue('backupRetention', map.get('backupRetention') || '7'),
    maxAttachments: parseValue('maxAttachments', map.get('maxAttachments') || ''),
    maxVideoDurationSeconds: parseValue('maxVideoDurationSeconds', map.get('maxVideoDurationSeconds') || ''),
    maxUploadSizeMb: parseValue('maxUploadSizeMb', map.get('maxUploadSizeMb') || ''),
    brandPreset: parseValue('brandPreset', map.get('brandPreset') || ''),
    brandColor: parseValue('brandColor', map.get('brandColor') || ''),
    brandName: parseValue('brandName', map.get('brandName') || ''),
    brandLogo: parseValue('brandLogo', map.get('brandLogo') || ''),
    themesOffered: parseValue('themesOffered', map.get('themesOffered') || ''),
    themeDefault: parseValue('themeDefault', map.get('themeDefault') || ''),
    navLinks: parseValue('navLinks', map.get('navLinks') || ''),
    mapProvider: parseValue('mapProvider', map.get('mapProvider') || 'openstreetmap'),
    mapTileUrl: parseValue('mapTileUrl', map.get('mapTileUrl') || ''),
    mapAttribution: parseValue('mapAttribution', map.get('mapAttribution') || ''),
    mapGeocodingUrl: parseValue('mapGeocodingUrl', map.get('mapGeocodingUrl') || ''),
    mapTileCoordinateSystem: parseValue('mapTileCoordinateSystem', map.get('mapTileCoordinateSystem') || 'wgs84'),
    mapGeocodingCoordinateSystem: parseValue(
      'mapGeocodingCoordinateSystem',
      map.get('mapGeocodingCoordinateSystem') || 'wgs84'
    ),
  }
}

export async function getAllSettings(): Promise<ServerSettings> {
  if (settingsCache && settingsCache.expiresAt > Date.now()) {
    return settingsCache.value
  }

  const value = await loadAllSettings()
  settingsCache = { value, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS }
  return value
}

// Thrown when a request carries more photos/videos than maxAttachments
// allows; app.ts's error handler turns it into a translated 400.
export class TooManyAttachmentsError extends Error {
  constructor(public max: number) {
    super('tooManyAttachments')
  }
}

// `existing` is what an edited post/comment already holds: an edit that
// doesn't grow the list passes even over the cap, so lowering the setting
// (or the old 20-per-post cap) never makes an existing post uneditable.
export async function assertAttachmentLimit(count: number, existing = 0): Promise<void> {
  const { maxAttachments } = await getAllSettings()
  if (count > maxAttachments && count > existing) throw new TooManyAttachmentsError(maxAttachments)
}

export async function updateSettings(partial: Partial<ServerSettings>) {
  const entries = Object.entries(partial).filter(([key]) => SETTING_KEYS.includes(key as keyof ServerSettings))

  for (const [key, value] of entries) {
    const serialized = serializeValue(key as keyof ServerSettings, value)
    await prisma.setting.upsert({
      where: { key },
      update: { value: serialized },
      create: { key, value: serialized },
    })
  }

  settingsCache = null
  if (partial.immichServerUrl !== undefined) await deletePersonalConnectionsForOtherServer(partial.immichServerUrl)
  return getAllSettings()
}

// Credentials for other systems. The admin API never returns their values:
// a stolen admin session or token would otherwise also hand over the SMTP
// account, the OIDC client secret and the Immich API key. Responses carry an
// empty string plus a `<key>Set` flag instead; see redactSettings().
export const SECRET_SETTING_KEYS = [
  'oidcClientSecret',
  'smtpPass',
  'immichApiKey',
  'immichMirrorApiKey',
  'ntfyAccessToken',
] as const
export type SecretSettingKey = (typeof SECRET_SETTING_KEYS)[number]

// Settings a Famlin backup carries (services/export.ts) and a restore writes
// back (services/import.ts): everything except credentials, which an admin
// re-enters after a restore, and branding, which travels in its own file.
export const RESTORABLE_SETTING_KEYS: readonly (keyof ServerSettings)[] = SETTING_KEYS.filter(
  (key) => !(SECRET_SETTING_KEYS as readonly string[]).includes(key) && !key.startsWith('brand')
)

export type RedactedServerSettings = ServerSettings & Record<`${SecretSettingKey}Set`, boolean>

export function redactSettings(settings: ServerSettings): RedactedServerSettings {
  const redacted = { ...settings } as RedactedServerSettings
  for (const key of SECRET_SETTING_KEYS) {
    redacted[`${key}Set`] = settings[key] !== ''
    redacted[key] = ''
  }
  return redacted
}

// Where each secret is sent. Changing one of these without supplying the
// secret again removes the stored secret: otherwise whoever holds an admin
// session could point the SMTP host, OIDC issuer or Immich URL at a server of
// their own and have Famlin deliver the secret it refuses to show them.
export const SECRET_DESTINATION_KEYS = {
  oidcClientSecret: 'oidcIssuer',
  smtpPass: 'smtpHost',
  immichApiKey: 'immichServerUrl',
  immichMirrorApiKey: 'immichServerUrl',
  ntfyAccessToken: 'ntfyServerUrl',
} as const satisfies Record<SecretSettingKey, keyof ServerSettings>

export const sameDestination = (a: string, b: string) => a.trim().replace(/\/+$/, '') === b.trim().replace(/\/+$/, '')

// The write side of redactSettings(). A client that read the redacted
// settings sends the secrets back as empty strings, so empty (or omitted)
// means "keep the stored value" and `null` is the explicit "remove it".
export function applySecretWriteRules<
  T extends Partial<Record<SecretSettingKey, string | null>> & Partial<Omit<ServerSettings, SecretSettingKey>>,
>(body: T, current: ServerSettings): Omit<T, SecretSettingKey> & Partial<Record<SecretSettingKey, string>> {
  const { oidcClientSecret, smtpPass, immichApiKey, immichMirrorApiKey, ntfyAccessToken, ...rest } = body
  const secrets: Partial<Record<SecretSettingKey, string>> = {}
  for (const [name, value] of Object.entries({
    oidcClientSecret,
    smtpPass,
    immichApiKey,
    immichMirrorApiKey,
    ntfyAccessToken,
  })) {
    const key = name as SecretSettingKey
    const destination = SECRET_DESTINATION_KEYS[key]
    const next = body[destination]
    if (value === null) secrets[key] = ''
    else if (value) secrets[key] = value
    else if (typeof next === 'string' && !sameDestination(next, current[destination])) secrets[key] = ''
  }
  return { ...rest, ...secrets }
}

// For writers that bypass updateSettings() (the archive restore in
// services/import.ts writes branding rows inside its own transaction).
export function invalidateSettingsCache() {
  settingsCache = null
}

// Test-only escape hatch: the cache above is keyed purely on wall-clock time,
// so a test that truncates the Setting table directly (bypassing
// updateSettings()) would otherwise keep serving a previous test's cached
// values for up to SETTINGS_CACHE_TTL_MS.
export function __resetSettingsCacheForTests() {
  settingsCache = null
}

export async function getSetting<K extends keyof ServerSettings>(key: K): Promise<ServerSettings[K]> {
  const settings = await getAllSettings()
  return settings[key]
}

export async function isEmailAllowed(email: string): Promise<boolean> {
  const allowed = await getSetting('allowedEmails')
  if (allowed.length === 0) return true
  return allowed.includes(email.toLowerCase().trim())
}

export interface OidcSettings {
  name: string
  issuer: string
  clientId: string
  // Only present for providers (e.g. Google) that reject a secretless PKCE
  // exchange — see exchangeOidcCode() in plugins/auth.ts. Never returned by
  // the public GET /api/auth/oidc-config endpoint.
  clientSecret: string
  scopes: string
}

export async function getOidcSettings(): Promise<OidcSettings> {
  const settings = await getAllSettings()
  return {
    name: settings.oidcName,
    issuer: settings.oidcIssuer.trim().replace(/\/$/, ''),
    clientId: settings.oidcClientId.trim(),
    clientSecret: settings.oidcClientSecret.trim(),
    scopes: settings.oidcScopes,
  }
}

// Sign in with Apple needs no per-deployment registration: the audience it
// verifies against is the client app's bundle id, which ships in the app
// build. The default covers the official app; the setting only exists so a
// self-hoster distributing their own iOS build (necessarily under their own
// bundle id, since Apple scopes those per developer account) can add it.
// Comma-separated; the default is always accepted alongside any extras.
export async function getAppleSettings(): Promise<{ bundleIds: string[] }> {
  const settings = await getAllSettings()
  const extra = settings.appleBundleIds
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)
  return { bundleIds: [...new Set([DEFAULT_APPLE_BUNDLE_ID, ...extra])] }
}

export interface ImmichSettings {
  serverUrl: string
  apiKey: string
  configured: boolean
}

// `key: 'mirror'` returns the upload mirror's write key (immichMirrorApiKey)
// against the same server; `configured` then needs that key.
export async function getImmichSettings(key: 'read' | 'mirror' = 'read'): Promise<ImmichSettings> {
  const settings = await getAllSettings()
  const serverUrl = settings.immichServerUrl.trim().replace(/\/$/, '')
  const apiKey = (key === 'mirror' ? settings.immichMirrorApiKey : settings.immichApiKey).trim()
  return { serverUrl, apiKey, configured: !!serverUrl && !!apiKey }
}

export interface LocalMediaSettings {
  // Absolute path (inside the container) whose immediate subdirectories are
  // the linkable "albums" of the local-folder media provider.
  rootPath: string
  configured: boolean
}

export async function getLocalMediaSettings(): Promise<LocalMediaSettings> {
  const settings = await getAllSettings()
  const rootPath = settings.localMediaPath.trim().replace(/\/+$/, '')
  return { rootPath, configured: !!rootPath }
}
