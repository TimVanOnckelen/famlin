"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.passkeyErrorCode = passkeyErrorCode;
exports.fetchPasskeyConfig = fetchPasskeyConfig;
exports.startPasskeyLogin = startPasskeyLogin;
exports.finishPasskeyLogin = finishPasskeyLogin;
exports.finishPasskeyLoginForHandoff = finishPasskeyLoginForHandoff;
exports.fetchPasskeys = fetchPasskeys;
exports.startPasskeyRegistration = startPasskeyRegistration;
exports.finishPasskeyRegistration = finishPasskeyRegistration;
exports.deletePasskey = deletePasskey;
const client_1 = require("./client");
function passkeyErrorCode(error) {
    const code = error?.response?.data?.code;
    return typeof code === 'string' && (code.startsWith('passkey') || code === 'currentPasswordIncorrect')
        ? code
        : null;
}
async function fetchPasskeyConfig() {
    // requires-feature: passkeys
    const response = await client_1.api.get('/auth/passkeys/config');
    return response.data;
}
async function startPasskeyLogin() {
    // requires-feature: passkeys
    const response = await client_1.api.post('/auth/passkeys/login/options');
    return response.data;
}
async function finishPasskeyLogin(challengeId, credential) {
    // requires-feature: passkeys
    const response = await client_1.api.post('/auth/passkeys/login/verify', { challengeId, response: credential });
    return response.data;
}
// For the mobile app's browser detour: a one-time code instead of the
// session, redeemed by the app at POST /auth/oidc/mobile-handoff.
async function finishPasskeyLoginForHandoff(challengeId, credential) {
    // requires-feature: passkeys
    const response = await client_1.api.post('/auth/passkeys/login/verify', {
        challengeId,
        response: credential,
        handoff: true,
    });
    return response.data.handoff;
}
async function fetchPasskeys() {
    // requires-feature: passkeys
    const response = await client_1.api.get('/auth/passkeys');
    return response.data;
}
// `currentPassword` is required for an account that has a password.
async function startPasskeyRegistration(currentPassword) {
    // requires-feature: passkeys
    const response = await client_1.api.post('/auth/passkeys/register/options', { currentPassword });
    return response.data;
}
async function finishPasskeyRegistration(challengeId, credential, name) {
    // requires-feature: passkeys
    const response = await client_1.api.post('/auth/passkeys/register/verify', {
        challengeId,
        response: credential,
        name,
    });
    return response.data;
}
async function deletePasskey(id) {
    // requires-feature: passkeys
    await client_1.api.delete(`/auth/passkeys/${encodeURIComponent(id)}`);
}
