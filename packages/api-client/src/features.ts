import type { ServerInfo } from './auth'

// Named server capabilities, mirroring SERVER_FEATURES in
// backend/src/serverFeatures.ts (issue #380). Clients detect what an older
// self-hosted server can do by these names, never by comparing versions.
// Ids are stable — never renamed or removed — and a new client-visible
// capability adds its id on both sides. The comment is the first release.
export type ServerFeature =
  | 'accountDeletion' // 0.6.3
  | 'circles' // 0.7.0
  | 'stories' // 0.8.0
  | 'memberExport' // 0.8.0
  | 'giftLists' // 0.8.5
  | 'uploadProcessing' // 0.8.7
  | 'livePhotos' // 0.8.7
  | 'deviceDiagnostics' // after 0.8.7
  | 'wiki' // after 0.8.7
  | 'diagnosticReports' // after 0.8.7
  | 'giftListGuests' // after 0.8.7
  | 'paginatedComments' // after 0.8.7
  | 'configurableLimits' // after 0.8.7
  | 'calendarFeed' // after 0.8.7
  | 'directMessages' // after 0.10.0
  | 'familyAdmins' // after 0.10.1
  | 'uiThemes' // after 0.10.1
  | 'themeCatalogs' // after 0.10.1
  | 'customNavLinks' // after 0.11.0
  | 'smartPhotoSearch' // after 0.11.0
  | 'commentKindFilter' // after 0.11.0
  | 'mapSettings' // after 0.12.0
  | 'postIdempotency' // after 0.12.0
  | 'ntfyNotifications' // after 0.12.0
  | 'personalImmich' // after 0.14.0
  | 'searchAllFamilies' // after 0.14.0
  | 'notificationLanguage' // after 0.14.0
  | 'realtimeEvents' // after 0.14.0
  | 'twoFactorAuth' // after 0.14.0
  | 'passkeys' // after 0.14.0

// What a server that sends no `features` array is known to support.
// Servers started advertising features after 0.8.7, so one without the
// field could be anything from the support-window floor (0.5.0) up to
// 0.8.7 — the baseline may therefore only hold features every server since
// 0.5.0 has. Every id above is newer than that, so the baseline is empty;
// it only grows if an id is added for a capability 0.5.0 already had.
// The rest split in two: ids in PRE_FEATURE_LIST_FEATURES below may exist
// on such a server without it saying so (a 0.8.7 server has stories,
// circles, gift lists and upload processing), so they are "unknown" there —
// clients try the endpoint and treat a 404 as unsupported. Every other id
// is "unsupported" there (see serverFeatureSupport() below).
export const IMPLICIT_BASELINE_FEATURES: readonly ServerFeature[] = []

// Ids whose capability shipped *before* the release that introduced the
// `features` field (i.e. in 0.8.7 or earlier), so a server without the
// field may or may not have them: "unknown" there. Any id not listed here
// shipped in or after that release, so a server without `features`
// definitely lacks it: "unsupported", and clients never send a request
// that would only 404. Closed list — never add to it: a new id is
// automatically "unsupported" on featureless servers, with no extra step.
export const PRE_FEATURE_LIST_FEATURES: readonly ServerFeature[] = [
  'accountDeletion',
  'circles',
  'stories',
  'memberExport',
  'giftLists',
  'uploadProcessing',
  'livePhotos',
]

// Strict check against a server-info response: true only when the server
// advertises the feature (or it's in the implicit baseline). `null`/
// `undefined` (not loaded yet, or the request failed) and a response
// without `features` (an older server) both count as not advertised. Use
// serverFeatureSupport() to decide whether to *offer* a feature — this is
// false on servers that may well have it.
export function serverSupports(serverInfo: ServerInfo | null | undefined, feature: ServerFeature): boolean {
  return serverFeatureSupport(serverInfo, feature) === 'supported'
}

export type FeatureSupport = 'supported' | 'unsupported' | 'unknown'

// Three-state check, the one clients gate UI on:
// - 'supported': the server lists the feature (or it's in the baseline).
// - 'unsupported': the server sends a `features` list without it — hide
//   the feature and never call its endpoints.
// - 'unknown': server-info hasn't loaded/failed, or the server predates the
//   `features` field (0.8.7 and older) and the feature is one such a server
//   may have (PRE_FEATURE_LIST_FEATURES). Try the feature anyway, and treat
//   a 404 from its endpoint (isNotFoundError) as unsupported: hide it, no
//   retry. On a server without `features`, any other id is 'unsupported'.
export function serverFeatureSupport(
  serverInfo: ServerInfo | null | undefined,
  feature: ServerFeature
): FeatureSupport {
  if (IMPLICIT_BASELINE_FEATURES.includes(feature)) return 'supported'
  if (!serverInfo) return 'unknown'
  if (!Array.isArray(serverInfo.features)) {
    return PRE_FEATURE_LIST_FEATURES.includes(feature) ? 'unknown' : 'unsupported'
  }
  return serverInfo.features.includes(feature) ? 'supported' : 'unsupported'
}

// Whether a request failed with a 404 — the "unknown" fallback's signal
// that an older server doesn't have the endpoint at all.
export function isNotFoundError(error: unknown): boolean {
  return (error as { response?: { status?: number } } | null | undefined)?.response?.status === 404
}

// The language to report as the member's notification language, or null when
// there is nothing to send: the server can't store one, or the member already
// has one. An app calls this once it knows the server and the member, so
// notifications follow the app's language from the first sign-in; a language
// the member picks later is sent with updateMe({ language }) directly.
export function notificationLanguageToSync(
  serverInfo: ServerInfo | null | undefined,
  user: { language?: string | null } | null | undefined,
  appLanguage: string | undefined
): string | null {
  if (!user || !appLanguage || user.language) return null
  return serverSupports(serverInfo, 'notificationLanguage') ? appLanguage : null
}
