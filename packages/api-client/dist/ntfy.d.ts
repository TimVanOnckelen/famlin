export interface NtfyConfig {
    /** Whether the admin turned ntfy on. */
    enabled: boolean;
    /** The ntfy server to subscribe on; null while disabled. */
    serverUrl: string | null;
    /** The member's own topic; null = not subscribed. */
    topic: string | null;
}
export declare function fetchNtfyConfig(): Promise<NtfyConfig>;
export declare function sendNtfyTest(): Promise<void>;
export declare const NTFY_TOPIC_PATTERN: RegExp;
export declare function ntfyTopicFromBytes(bytes: Uint8Array): string;
export declare function ntfyTopicUrl(serverUrl: string, topic: string): string;
export declare function ntfySubscribeLink(serverUrl: string, topic: string): string | null;
