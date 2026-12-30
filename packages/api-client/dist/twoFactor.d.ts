export interface TwoFactorStatus {
    available: boolean;
    enabled: boolean;
    enabledAt: string | null;
    recoveryCodesLeft: number;
}
export interface TwoFactorSetup {
    secret: string;
    otpauthUrl: string;
}
export type TwoFactorErrorCode = 'twoFactorRequired' | 'twoFactorInvalid' | 'twoFactorLocked' | 'twoFactorAlreadyEnabled' | 'twoFactorNotStarted' | 'twoFactorNotEnabled' | 'currentPasswordIncorrect';
export declare function twoFactorErrorCode(error: unknown): TwoFactorErrorCode | null;
export declare function fetchTwoFactorStatus(): Promise<TwoFactorStatus>;
export declare function startTwoFactorSetup(currentPassword: string): Promise<TwoFactorSetup>;
export declare function enableTwoFactor(code: string): Promise<string[]>;
export declare function disableTwoFactor(currentPassword: string, code: string): Promise<void>;
export declare function regenerateRecoveryCodes(currentPassword: string, code: string): Promise<string[]>;
