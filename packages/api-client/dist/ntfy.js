"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.NTFY_TOPIC_PATTERN = void 0;
exports.fetchNtfyConfig = fetchNtfyConfig;
exports.sendNtfyTest = sendNtfyTest;
exports.ntfyTopicFromBytes = ntfyTopicFromBytes;
exports.ntfyTopicUrl = ntfyTopicUrl;
exports.ntfySubscribeLink = ntfySubscribeLink;
const client_1 = require("./client");
async function fetchNtfyConfig() {
    // requires-feature: ntfyNotifications
    const res = await client_1.api.get('/notifications/ntfy');
    return res.data;
}
// Publishes a test notification to the member's topic. Rejects with the
// server's `code` (`ntfyDisabled`, `ntfyTopicMissing`, `ntfyUnreachable`,
// `ntfyRejected`) in the axios error's response body.
async function sendNtfyTest() {
    // requires-feature: ntfyNotifications
    await client_1.api.post('/notifications/ntfy/test');
}
// What ntfy accepts as a topic name (mirrors ntfyTopicSchema on the server).
exports.NTFY_TOPIC_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const TOPIC_ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
// A hard-to-guess topic: on a public server the topic name is the only thing
// keeping others from reading it. Takes the random bytes from the caller
// (crypto.getRandomValues on web, expo-crypto on mobile) so this package
// needs no platform API; 20 characters from 36 ≈ 103 bits.
function ntfyTopicFromBytes(bytes) {
    if (bytes.length < 20)
        throw new Error('ntfyTopicFromBytes needs at least 20 random bytes');
    let suffix = '';
    for (let i = 0; i < 20; i++)
        suffix += TOPIC_ALPHABET[bytes[i] % TOPIC_ALPHABET.length];
    return `famlin-${suffix}`;
}
// The topic's page on the ntfy server (the ntfy web app subscribes from it).
function ntfyTopicUrl(serverUrl, topic) {
    return `${serverUrl.replace(/\/+$/, '')}/${encodeURIComponent(topic)}`;
}
// The ntfy:// deep link that makes the ntfy app subscribe to the topic
// (https://docs.ntfy.sh/subscribe/phone/#ntfy-links); `secure=false` for a
// server reached over plain http.
function ntfySubscribeLink(serverUrl, topic) {
    let url;
    try {
        url = new URL(serverUrl);
    }
    catch {
        return null;
    }
    const path = url.pathname.replace(/\/+$/, '');
    const link = `ntfy://${url.host}${path}/${encodeURIComponent(topic)}`;
    return url.protocol === 'http:' ? `${link}?secure=false` : link;
}
