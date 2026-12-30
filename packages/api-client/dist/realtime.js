"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.parseSseBlocks = parseSseBlocks;
exports.connectRealtime = connectRealtime;
const client_1 = require("./client");
const storage_1 = require("./storage");
const RETRY_MIN_MS = 2000;
const RETRY_MAX_MS = 30000;
// Splits what has arrived so far into complete SSE blocks and the remainder.
function parseSseBlocks(buffer) {
    const events = [];
    const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n');
    const rest = blocks.pop() ?? '';
    for (const block of blocks) {
        let event = 'message';
        const data = [];
        for (const line of block.split('\n')) {
            if (line.startsWith('event:'))
                event = line.slice(6).trim();
            else if (line.startsWith('data:'))
                data.push(line.slice(5).trim());
        }
        if (data.length)
            events.push({ event, data: data.join('\n') });
    }
    return { events, rest };
}
// Opens the stream and keeps it open, reconnecting with a growing delay.
// Returns the function that closes it for good. It stops by itself when the
// session is refused (401/403) or the server has no such endpoint (404).
function connectRealtime(handlers) {
    // requires-feature: realtimeEvents
    const controller = new AbortController();
    let stopped = false;
    let retryMs = RETRY_MIN_MS;
    let timer = null;
    const run = async () => {
        if (stopped)
            return;
        let giveUp = false;
        try {
            const baseUrl = (0, client_1.getApiBaseUrl)();
            const token = await (0, storage_1.getStorageAdapter)().getItem(storage_1.TOKEN_KEY);
            if (!baseUrl || !token)
                return;
            const response = await fetch(`${baseUrl}/events`, {
                headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
                signal: controller.signal,
                cache: 'no-store',
            });
            if (!response.ok || !response.body) {
                giveUp = response.status === 401 || response.status === 403 || response.status === 404;
                return;
            }
            retryMs = RETRY_MIN_MS;
            handlers.onStatus?.(true);
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            for (;;) {
                const { value, done } = await reader.read();
                if (done)
                    break;
                const parsed = parseSseBlocks(buffer + decoder.decode(value, { stream: true }));
                buffer = parsed.rest;
                for (const { event, data } of parsed.events) {
                    if (event !== 'notification')
                        continue;
                    try {
                        handlers.onSignal(JSON.parse(data));
                    }
                    catch {
                        // A block this version doesn't understand.
                    }
                }
            }
        }
        catch {
            // Network error or abort: retried below unless stopped.
        }
        finally {
            handlers.onStatus?.(false);
            if (!stopped && !giveUp) {
                timer = setTimeout(() => void run(), retryMs);
                retryMs = Math.min(retryMs * 2, RETRY_MAX_MS);
            }
        }
    };
    void run();
    return () => {
        stopped = true;
        if (timer)
            clearTimeout(timer);
        controller.abort();
    };
}
