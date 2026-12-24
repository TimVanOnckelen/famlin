"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchPersonalImmichConnection = fetchPersonalImmichConnection;
exports.testPersonalImmichKey = testPersonalImmichKey;
exports.connectPersonalImmich = connectPersonalImmich;
exports.startPersonalImmichSso = startPersonalImmichSso;
exports.finishPersonalImmichSso = finishPersonalImmichSso;
exports.disconnectPersonalImmich = disconnectPersonalImmich;
exports.fetchPersonalImmichTimeline = fetchPersonalImmichTimeline;
exports.fetchPersonalImmichAlbums = fetchPersonalImmichAlbums;
exports.fetchPersonalImmichAlbumPhotos = fetchPersonalImmichAlbumPhotos;
exports.sharePersonalImmichPhotos = sharePersonalImmichPhotos;
const client_1 = require("./client");
const uploads_1 = require("./uploads");
async function fetchPersonalImmichConnection() {
    // requires-feature: personalImmich
    return (await client_1.api.get('/personal-immich/connection')).data;
}
async function testPersonalImmichKey(apiKey) {
    // requires-feature: personalImmich
    return (await client_1.api.post('/personal-immich/connection/test', { apiKey })).data;
}
async function connectPersonalImmich(apiKey) {
    // requires-feature: personalImmich
    return (await client_1.api.put('/personal-immich/connection', { apiKey })).data;
}
// Connecting through Immich's own SSO login. `start` returns the identity
// provider's URL to send the member to. It comes back at
// `<web origin>/profile#immich-sso?<query>` or `famlin://immich-sso?<query>`;
// pass that query, untouched, to `finish` in the same signed-in session.
async function startPersonalImmichSso(platform) {
    // requires-feature: personalImmich
    return (await client_1.api.post('/personal-immich/connection/sso/start', { platform })).data;
}
async function finishPersonalImmichSso(query) {
    // requires-feature: personalImmich
    return (await client_1.api.post('/personal-immich/connection/sso/finish', { query })).data;
}
// `skipFailed` (with 'keep'): finish anyway, leaving only the reduced copy of
// the items that can't be copied.
async function disconnectPersonalImmich(sharedMedia, skipFailed = false) {
    // requires-feature: personalImmich
    const response = await client_1.api.post('/personal-immich/connection/disconnect', {
        sharedMedia,
        skipFailed,
    });
    return response.data;
}
async function fetchPersonalImmichTimeline(opts) {
    // requires-feature: personalImmich
    const response = await client_1.api.get('/personal-immich/timeline', {
        params: { cursor: opts?.cursor, take: opts?.take, favorites: opts?.favorites ? 'true' : undefined },
    });
    return response.data;
}
async function fetchPersonalImmichAlbums() {
    // requires-feature: personalImmich
    return (await client_1.api.get('/personal-immich/albums')).data;
}
async function fetchPersonalImmichAlbumPhotos(albumId, opts) {
    // requires-feature: personalImmich
    const response = await client_1.api.get(`/personal-immich/albums/${albumId}/photos`, {
        params: { cursor: opts?.cursor, take: opts?.take },
    });
    return response.data;
}
// All or nothing. The server fetches a reduced copy of each item, so this can
// take a while.
async function sharePersonalImmichPhotos(assetIds) {
    // requires-feature: personalImmich
    const response = await client_1.api.post('/personal-immich/share', { assetIds }, { timeout: uploads_1.UPLOAD_TIMEOUT_MS });
    return response.data.items;
}
