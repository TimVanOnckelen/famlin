import type { LoginResponse } from './auth';
export interface Passkey {
    id: string;
    name: string;
    createdAt: string;
    lastUsedAt: string | null;
    backedUp: boolean;
    usable: boolean;
}
export interface PasskeyList {
    enabled: boolean;
    items: Passkey[];
}
export interface PasskeyCeremony<Options = unknown> {
    challengeId: string;
    options: Options;
}
export type PasskeyErrorCode = 'passkeysDisabled' | 'passkeyChallengeExpired' | 'passkeyFailed' | 'passkeyLimit' | 'passkeyExists' | 'currentPasswordIncorrect';
export declare function passkeyErrorCode(error: unknown): PasskeyErrorCode | null;
export interface PasskeyConfig {
    enabled: boolean;
    origin?: string;
}
export declare function fetchPasskeyConfig(): Promise<PasskeyConfig>;
export declare function startPasskeyLogin<Options = unknown>(): Promise<PasskeyCeremony<Options>>;
export declare function finishPasskeyLogin(challengeId: string, credential: unknown): Promise<LoginResponse>;
export declare function finishPasskeyLoginForHandoff(challengeId: string, credential: unknown): Promise<string>;
export declare function fetchPasskeys(): Promise<PasskeyList>;
export declare function startPasskeyRegistration<Options = unknown>(currentPassword?: string): Promise<PasskeyCeremony<Options>>;
export declare function finishPasskeyRegistration(challengeId: string, credential: unknown, name: string): Promise<PasskeyList>;
export declare function deletePasskey(id: string): Promise<void>;
