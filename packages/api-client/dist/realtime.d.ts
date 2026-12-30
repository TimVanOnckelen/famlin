export interface RealtimeSignal {
    type: string;
    postId?: string | null;
    storyId?: string | null;
    chatConversationId?: string | null;
    chatGroupId?: string | null;
}
export interface RealtimeHandlers {
    onSignal: (signal: RealtimeSignal) => void;
    onStatus?: (connected: boolean) => void;
}
export declare function parseSseBlocks(buffer: string): {
    events: {
        event: string;
        data: string;
    }[];
    rest: string;
};
export declare function connectRealtime(handlers: RealtimeHandlers): () => void;
