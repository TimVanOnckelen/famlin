// Named (not `export *`) re-exports here are deliberate: TS compiles
// `export *` to a runtime `__exportStar(require(...), exports)` call, whose
// re-exported names Rollup's production build can't statically resolve —
// that breaks `vite build` for any consumer (e.g. web/) even though it works
// fine under ts-jest/Metro/`tsc --noEmit`. Named re-exports compile to
// statically analyzable `Object.defineProperty` getters instead.
export type { StorageAdapter } from './storage'
export { setStorageAdapter, getStorageAdapter, TOKEN_KEY, SERVER_URL_KEY } from './storage'

export {
  api,
  setApiBaseUrl,
  getCurrentServerUrl,
  setMediaToken,
  getCurrentMediaToken,
  initApiBaseUrl,
  setUnauthorizedHandler,
  setLanguageResolver,
} from './client'

export type {
  LoginResponse,
  OidcConfig,
  NotificationPrefs,
  UpdateMeBody,
  ServerInfo,
  ServerLimits,
  Branding,
  BrandPalette,
  BrandSemantic,
} from './auth'
export {
  fetchOidcConfig,
  loginWithOidc,
  loginWithApple,
  exchangeOidcMobileHandoff,
  exchangeOidcCode,
  loginWithPassword,
  fetchMe,
  updateMe,
  fetchNotificationConfig,
  fetchServerInfo,
  resolveServerLimits,
  getBrandingAssetUrl,
  changePassword,
  deleteAccount,
  downloadMyExport,
  getMyExportRequest,
} from './auth'

export { compareVersions } from './version'

export type { ServerFeature, FeatureSupport } from './features'
export {
  serverSupports,
  serverFeatureSupport,
  notificationLanguageToSync,
  isNotFoundError,
  IMPLICIT_BASELINE_FEATURES,
  PRE_FEATURE_LIST_FEATURES,
} from './features'

export {
  generateRandomString,
  generateCodeChallenge,
  startBrowserOidcLogin,
  completeBrowserOidcLogin,
  clearBrowserOidcLogin,
} from './oidcBrowser'

export type { MediaGroupAlbum, MediaAsset, MediaPerson, PhotoItem, PhotoTimelinePage, PhotoSearchPage } from './media'
export {
  getGroupMediaAlbums,
  getGroupMediaPeople,
  getMediaAlbumAssets,
  getGroupPhotoTimeline,
  searchGroupPhotos,
} from './media'

// Legacy Immich-only equivalents of ./media — see the note in ./immich.ts.
export type { ImmichGroupAlbum, ImmichAsset } from './immich'
export { getGroupImmichAlbums, getImmichAlbumAssets } from './immich'

export type { InvitePreview } from './invites'
export { fetchInvitePreview, registerViaInvite, acceptInvite } from './invites'

export {
  getUploadUrl,
  refreshMediaToken,
  ensureFreshMediaToken,
  uploadFiles,
  fetchUploadProcessing,
  uploadFilesInSession,
  uploadKey,
  UPLOAD_TIMEOUT_MS,
} from './uploads'

export type {
  ReactionType,
  User,
  Group,
  GroupMemberRole,
  Post,
  IntegrationLabel,
  PostPerson,
  PostReactor,
  PostType,
  PollOptionResult,
  PostPoll,
  PollCreateData,
  RsvpResponse,
  EventCreateData,
  PostEvent,
  TripTypeData,
  TripTraveler,
  TripLatestCheckin,
  TripEnrichment,
  TripCheckinMetadata,
  AlbumTypeData,
  AlbumContributor,
  AlbumLatestContribution,
  AlbumEnrichment,
  AlbumPhotoMetadata,
  GiftListTypeData,
  GiftListParticipant,
  GiftListGuest,
  GiftListEnrichment,
  GiftListItem,
  Comment,
  Notification,
} from './types'
export { REACTION_TYPES, RSVP_RESPONSES } from './types'

export { patchPostInCaches } from './postCache'

export type { GroupMember } from './groups'
export { fetchGroups, fetchGroupMembers } from './groups'

export type { FamilyCircle, FamilyCircleInput, FamilyInvite, FamilySettings, FamilySettingsUpdate } from './familyAdmin'
export {
  addFamilyCircleMember,
  createFamilyCircle,
  createFamilyInvite,
  deleteFamilyCircle,
  fetchFamilyCircles,
  fetchFamilyInvites,
  fetchFamilySettings,
  removeFamilyCircleMember,
  removeFamilyMember,
  revokeFamilyInvite,
  setMemberRole,
  updateFamilyCircle,
  updateFamilySettings,
} from './familyAdmin'

export type {
  FetchPostsParams,
  PostsPage,
  SearchPostsParams,
  CreatePostBody,
  UpdatePostBody,
  ReactionResult,
  CheckInTripBody,
  AddAlbumPhotosBody,
} from './posts'
export {
  fetchPosts,
  fetchAlbumPosts,
  fetchPost,
  fetchOnThisDay,
  searchPosts,
  fetchFavorites,
  createPost,
  updatePost,
  deletePost,
  reactToPost,
  fetchPostReactions,
  toggleFavoritePost,
  interactWithPost,
  votePoll,
  rsvpEvent,
  checkInTrip,
  closeTrip,
  setTripTravelers,
  addAlbumPhotos,
  closeAlbum,
} from './posts'

export type { GiftListItemBody, CreateGiftListItemBody, GiftListSettingsBody } from './giftLists'
export {
  fetchMyGiftLists,
  fetchGiftListItems,
  createGiftListItem,
  updateGiftListItem,
  deleteGiftListItem,
  reorderGiftListItems,
  addGiftListGuest,
  renameGiftListGuest,
  removeGiftListGuest,
  updateGiftListSettings,
  setGiftListParticipants,
  drawGiftList,
  leaveGiftList,
  isGiftDrawResetConflict,
} from './giftLists'

export type {
  WikiPerson,
  WikiPageSummary,
  WikiPage,
  WikiCategory,
  WikiPageListParams,
  CreateWikiPageBody,
  UpdateWikiPageBody,
} from './wiki'
export {
  fetchWikiPages,
  fetchWikiCategories,
  fetchWikiPage,
  createWikiPage,
  updateWikiPage,
  deleteWikiPage,
  wikiConflictPage,
} from './wiki'
export type { WikiInline, WikiListItem, WikiBlock } from './wikiMarkdown'
export {
  parseWikiMarkdown,
  parseWikiInline,
  wikiLinkTarget,
  isWikiImageSrc,
  wikiPostPath,
  wikiPostLabel,
  wikiPostLinkMarkdown,
} from './wikiMarkdown'

export type { CreateCommentBody, UpdateCommentBody, CommentsPage, CommentKind } from './comments'
export {
  fetchComments,
  fetchCommentsPage,
  flattenCommentPages,
  patchCommentInCaches,
  addCommentToCaches,
  pagedCommentsQueryKey,
  commentMatchesKind,
  COMMENTS_PAGE_SIZE,
  createComment,
  updateComment,
  deleteComment,
  reactToComment,
} from './comments'

export type { CommentGroup } from './commentGroups'
export { commentAttachments, flattenReplies, groupCommentAttachments } from './commentGroups'

export type {
  ChatMessage,
  ChatMessagesPage,
  CreateChatMessageBody,
  ChatMessageKind,
  ChatMessageReply,
  SendChatMessageBody,
  ChatEligiblePerson,
  ChatPeoplePage,
  ChatConversationKind,
  ChatConversationParticipant,
  ChatConversationLastMessage,
  ChatConversation,
  ChatConversationInboxItem,
  ChatConversationsPage,
  ChatConversationList,
  CreateChatConversationBody,
  ChatConversationMessage,
  ChatConversationMessagesPage,
  FetchChatConversationMessagesParams,
  ChatConversationUnreadCounts,
} from './chat'
export {
  fetchChatMessages,
  sendChatMessage,
  deleteChatMessage,
  markChatRead,
  fetchChatUnreadCounts,
  fetchChatPeople,
  fetchChatConversations,
  createChatConversation,
  fetchChatConversationMessages,
  sendChatConversationMessage,
  markChatConversationRead,
  fetchChatConversationUnreadCounts,
  isChatEncryptionSupported,
  chatConversationsQueryKey,
  chatPeopleQueryKey,
  chatMessagesQueryKey,
  chatUnreadConversationsQueryKey,
} from './chat'

export {
  fetchNotifications,
  fetchUnreadNotificationCount,
  markNotificationRead,
  markAllNotificationsRead,
} from './notifications'

export { registerPushToken, unregisterPushToken } from './pushTokens'

export type { DevicePlatform, PushPermission, DevicePayload, MemberDevice } from './devices'
export { reportDevice, unregisterDevice, fetchMyDevices } from './devices'
export type {
  DiagnosticFrameStats,
  FeedScrollReportData,
  FeedScrollDiagnosticReport,
  DiagnosticReportPayload,
} from './diagnostics'
export { sendDiagnosticReport } from './diagnostics'

export type { ApiToken, CreatedApiToken } from './apiTokens'
export { fetchApiTokens, createApiToken, revokeApiToken } from './apiTokens'

export type { CalendarFeedStatus, CreatedCalendarFeed } from './calendarFeed'
export { fetchCalendarFeed, createCalendarFeed, revokeCalendarFeed } from './calendarFeed'
export type { NtfyConfig } from './ntfy'
export {
  fetchNtfyConfig,
  sendNtfyTest,
  NTFY_TOPIC_PATTERN,
  ntfyTopicFromBytes,
  ntfyTopicUrl,
  ntfyServerHost,
  ntfySubscribeLink,
} from './ntfy'

export type {
  Story,
  StoryAuthor,
  StoryTray,
  StoryTrayAuthor,
  StoryHighlightsPage,
  StoryViewer,
  StoryReactor,
  StoryReply,
  CreateStoryBody,
} from './stories'
export {
  fetchStoryTray,
  fetchStoryHighlights,
  fetchStory,
  createStory,
  markStoryViewed,
  fetchStoryViews,
  reactToStory,
  fetchStoryReactions,
  replyToStory,
  fetchStoryReplies,
  pinStory,
  unpinStory,
  deleteStory,
  isStoryLive,
} from './stories'

export type { Circle, CircleMember } from './types'
export { fetchMyCircles, fetchCircleMembers, leaveCircle } from './circles'

export type { UploadProcessing } from './uploads'

export type { UploadResult, UploadSessionMedia } from './uploads'

// Opt-in member themes (issue #542).
export type {
  ThemePlatform,
  ThemeMinClient,
  ThemeAuthor,
  ThemeOption,
  ServerThemes,
  ThemeSummary,
  ThemeScreenshot,
  ThemeTokens,
  ThemeCatalog,
  ResolvedTheme,
  ThemeLayout,
  WebNav,
} from './themes'
export {
  DEFAULT_UI_THEME,
  fetchThemes,
  resolveUiTheme,
  localizedThemeText,
  isCommunityTheme,
  themeAuthorUrl,
  themeScreenshotUrl,
  screenshotsFor,
  resolveThemeLayout,
  STYLE_LAYOUT_DEFAULTS,
  THEME_LAYOUT_KEYS,
  WEB_NAV_VALUES,
} from './themes'
// Admin-configured navigation links (issue #582).
export type { NavLink } from './navLinks'
export { fetchNavLinks } from './navLinks'
export type { MapConfig, MapCoordinateSystem, MapProvider } from './maps'
export { DEFAULT_MAP_CONFIG, fetchMapConfig, openStreetMapLink } from './maps'
// A member's own Immich account (issue #660).
export type {
  PersonalImmichAccount,
  PersonalImmichStatus,
  PersonalImmichConnection,
  PersonalImmichTestResult,
  PersonalImmichPhoto,
  PersonalImmichPhotoPage,
  PersonalImmichAlbum,
  PersonalImmichShare,
} from './personalImmich'
export {
  fetchPersonalImmichConnection,
  testPersonalImmichKey,
  connectPersonalImmich,
  startPersonalImmichSso,
  finishPersonalImmichSso,
  disconnectPersonalImmich,
  fetchPersonalImmichTimeline,
  fetchPersonalImmichAlbums,
  fetchPersonalImmichAlbumPhotos,
  sharePersonalImmichPhotos,
} from './personalImmich'
export { connectRealtime, parseSseBlocks, type RealtimeSignal, type RealtimeHandlers } from './realtime'
export {
  fetchTwoFactorStatus,
  startTwoFactorSetup,
  enableTwoFactor,
  disableTwoFactor,
  regenerateRecoveryCodes,
  twoFactorErrorCode,
  type TwoFactorStatus,
  type TwoFactorSetup,
  type TwoFactorErrorCode,
} from './twoFactor'
export {
  fetchPasskeyConfig,
  startPasskeyLogin,
  finishPasskeyLogin,
  finishPasskeyLoginForHandoff,
  fetchPasskeys,
  startPasskeyRegistration,
  finishPasskeyRegistration,
  deletePasskey,
  passkeyErrorCode,
  type Passkey,
  type PasskeyList,
  type PasskeyConfig,
  type PasskeyCeremony,
  type PasskeyErrorCode,
} from './passkeys'
