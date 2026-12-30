import type { ServerInfo } from './auth';
export type ServerFeature = 'accountDeletion' | 'circles' | 'stories' | 'memberExport' | 'giftLists' | 'uploadProcessing' | 'livePhotos' | 'deviceDiagnostics' | 'wiki' | 'diagnosticReports' | 'giftListGuests' | 'paginatedComments' | 'configurableLimits' | 'calendarFeed' | 'directMessages' | 'familyAdmins' | 'uiThemes' | 'themeCatalogs' | 'customNavLinks' | 'smartPhotoSearch' | 'commentKindFilter' | 'mapSettings' | 'postIdempotency' | 'ntfyNotifications' | 'personalImmich' | 'searchAllFamilies' | 'notificationLanguage' | 'realtimeEvents' | 'twoFactorAuth' | 'passkeys';
export declare const IMPLICIT_BASELINE_FEATURES: readonly ServerFeature[];
export declare const PRE_FEATURE_LIST_FEATURES: readonly ServerFeature[];
export declare function serverSupports(serverInfo: ServerInfo | null | undefined, feature: ServerFeature): boolean;
export type FeatureSupport = 'supported' | 'unsupported' | 'unknown';
export declare function serverFeatureSupport(serverInfo: ServerInfo | null | undefined, feature: ServerFeature): FeatureSupport;
export declare function isNotFoundError(error: unknown): boolean;
export declare function notificationLanguageToSync(serverInfo: ServerInfo | null | undefined, user: {
    language?: string | null;
} | null | undefined, appLanguage: string | undefined): string | null;
