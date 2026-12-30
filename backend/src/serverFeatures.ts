// Named capabilities this server advertises in GET /api/auth/server-info's
// `features` array (issue #380), so a newer mobile app talking to an older
// self-hosted server can hide what that server can't do — by feature, never
// by comparing version numbers.
//
// Rules:
// - Ids are stable: never rename or remove one once released. A client only
//   ever asks "is X in the list?", so a renamed id reads as "unsupported" on
//   every server and silently hides the feature.
// - Every PR adding a client-visible capability (a new endpoint, response
//   field or behavior an app has to detect before using it) adds its id
//   here, plus the matching `ServerFeature` member in
//   packages/api-client/src/features.ts.
// - Servers that predate this list send no `features` at all; clients then
//   know only `IMPLICIT_BASELINE_FEATURES` (packages/api-client) for sure.
//   Ids for capabilities that shipped before this list
//   (`PRE_FEATURE_LIST_FEATURES` there) are "unknown" on such a server — try
//   it, and a 404 means unsupported — and every other id, i.e. anything
//   shipped with or after this list (deviceDiagnostics onward), is
//   "unsupported", so a new id needs no extra step on the client.
//   Ids for capabilities older than the server that introduced this list
//   must stay here too: a server sending the list without an id is read as
//   definitely lacking it.
//
// The comment after each id is the release that first shipped it.
export const SERVER_FEATURES = [
  'accountDeletion', // 0.6.3 — DELETE /api/auth/me (self-service account deletion)
  'circles', // 0.7.0 — Family Circles (/api/circles, post/story circleId)
  'stories', // 0.8.0 — /api/stories
  'memberExport', // 0.8.0 — GET /api/auth/me/export (member data export)
  'giftLists', // 0.8.5 — GIFT_LIST posts + /api/gift-lists
  'uploadProcessing', // 0.8.7 — GET /api/uploads/status/:assetKey + post upload metadata
  'livePhotos', // 0.8.7 — Live Photo pairing (`kind: 'livePhoto'`, `videoUrl`)
  'deviceDiagnostics', // unreleased after 0.8.7 — /api/devices
  'wiki', // unreleased after 0.8.7 — Family Wiki (/api/wiki)
  'diagnosticReports', // unreleased after 0.8.7 — POST /api/diagnostics/reports
  'giftListGuests', // unreleased after 0.8.7 — gift-list wishlists for people without an account
  'paginatedComments', // unreleased after 0.8.7 — GET /api/posts/:postId/comments?take=&cursor= (issue #130)
  'configurableLimits', // unreleased after 0.8.7 — server-info `limits` (issue #436)
  'calendarFeed', // unreleased after 0.8.7 — /api/calendar iCal feed + /api/auth/me/calendar-feed (issue #499)
  'directMessages', // unreleased after 0.10.0 — private one-to-one /api/chat conversations
  'familyAdmins', // unreleased after 0.10.1 — GroupMember.role + family-admin routes under /api/groups (issue #514)
  'themeCatalogs', // unreleased after 0.10.1 — installed community themes in /api/themes + server-info, /api/admin/theme-catalogs (issue #542)
  'themeLayouts', // unreleased after 0.10.1 — `layout` (menu placement) on theme options in /api/themes + server-info (issue #542)
  'uiThemes', // unreleased after 0.10.1 — User.uiTheme, server-info `themes`, /api/themes (issue #542)
  'customNavLinks', // unreleased after 0.11.0 — /api/nav-links, admin /api/admin/nav-links (issue #582)
  'smartPhotoSearch', // unreleased after 0.11.0 — GET /api/media/groups/:groupId/search (Immich smart search, issue #421)
  'commentKindFilter', // unreleased after 0.11.0 — GET /api/posts/:postId/comments?kind= + totalCount (issue #494)
  'mapSettings', // unreleased after 0.12.0 — GET /api/maps/config (map provider: OpenStreetMap, custom tile server or off)
  'postIdempotency', // unreleased after 0.12.0 — POST /api/posts `idempotencyKey` (a retried create returns the same post)
  'ntfyNotifications', // unreleased after 0.12.0 — ntfy notification channel: GET /api/notifications/ntfy, POST /ntfy/test, PATCH /api/auth/me `ntfyTopic`
  'personalImmich', // unreleased after 0.14.0 — members' own Immich accounts: /api/personal-immich, GET /api/uploads/:assetKey/original (issue #660)
  'searchAllFamilies', // unreleased after 0.14.0 — GET /api/posts/search without groupId / with groupIds, comment + title matches, `searchMatch`
  'notificationLanguage', // unreleased after 0.14.0 — User.language (PATCH /api/auth/me `language`): notifications in the member's own language
  'realtimeEvents', // unreleased after 0.14.0 — GET /api/events (Server-Sent Events: live signals for notifications and chat)
  'twoFactorAuth', // unreleased after 0.14.0 — two-step verification for password sign-in: /api/auth/2fa, `totpCode` on POST /api/auth/login
  'passkeys', // unreleased after 0.14.0 — passkey sign-in (opt-in setting `passkeysEnabled`): /api/auth/passkeys
] as const

export type ServerFeature = (typeof SERVER_FEATURES)[number]
