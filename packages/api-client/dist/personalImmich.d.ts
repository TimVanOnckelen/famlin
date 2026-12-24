export interface PersonalImmichAccount {
    name: string;
    email: string;
}
export type PersonalImmichStatus = 'disconnected' | 'connected' | 'reconnect' | 'disconnecting' | 'disconnectFailed';
export interface PersonalImmichConnection {
    enabled: boolean;
    ssoAvailable: boolean;
    status: PersonalImmichStatus;
    account: PersonalImmichAccount | null;
    keyPreview: string | null;
    sharedCount: number;
    disconnect: {
        mode: 'keep' | 'remove';
        remaining: number;
        failed: number;
    } | null;
}
export type PersonalImmichTestResult = {
    ok: true;
    account: PersonalImmichAccount;
} | {
    ok: false;
    error: 'unreachable' | 'unauthorized';
} | {
    ok: false;
    error: 'missingPermissions';
    missing: string[];
};
export interface PersonalImmichPhoto {
    assetId: string;
    type: 'IMAGE' | 'VIDEO';
    takenAt: string;
    width: number | null;
    height: number | null;
    durationSeconds: number | null;
    thumbnailUrl: string;
    previewUrl: string;
    videoUrl: string | null;
}
export interface PersonalImmichPhotoPage {
    items: PersonalImmichPhoto[];
    nextCursor: string | null;
}
export interface PersonalImmichAlbum {
    id: string;
    name: string;
    assetCount: number;
    sharedWithMe: boolean;
    thumbnailUrl: string | null;
}
export interface PersonalImmichShare {
    assetId: string;
    type: 'IMAGE' | 'VIDEO';
    url: string;
    thumbnailUrl: string | null;
}
export declare function fetchPersonalImmichConnection(): Promise<PersonalImmichConnection>;
export declare function testPersonalImmichKey(apiKey: string): Promise<PersonalImmichTestResult>;
export declare function connectPersonalImmich(apiKey: string): Promise<PersonalImmichConnection>;
export declare function startPersonalImmichSso(platform: 'web' | 'mobile'): Promise<{
    url: string;
}>;
export declare function finishPersonalImmichSso(query: string): Promise<PersonalImmichConnection>;
export declare function disconnectPersonalImmich(sharedMedia: 'keep' | 'remove', skipFailed?: boolean): Promise<PersonalImmichConnection>;
export declare function fetchPersonalImmichTimeline(opts?: {
    cursor?: string;
    take?: number;
    favorites?: boolean;
}): Promise<PersonalImmichPhotoPage>;
export declare function fetchPersonalImmichAlbums(): Promise<PersonalImmichAlbum[]>;
export declare function fetchPersonalImmichAlbumPhotos(albumId: string, opts?: {
    cursor?: string;
    take?: number;
}): Promise<PersonalImmichPhotoPage>;
export declare function sharePersonalImmichPhotos(assetIds: string[]): Promise<PersonalImmichShare[]>;
