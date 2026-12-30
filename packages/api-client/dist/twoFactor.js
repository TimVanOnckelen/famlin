"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.twoFactorErrorCode = twoFactorErrorCode;
exports.fetchTwoFactorStatus = fetchTwoFactorStatus;
exports.startTwoFactorSetup = startTwoFactorSetup;
exports.enableTwoFactor = enableTwoFactor;
exports.disableTwoFactor = disableTwoFactor;
exports.regenerateRecoveryCodes = regenerateRecoveryCodes;
const client_1 = require("./client");
// The server's `code` for a refused sign-in or two-step request, if any.
// `twoFactorRequired` on a password sign-in means: ask for the code and send
// loginWithPassword() again with it.
function twoFactorErrorCode(error) {
    const code = error?.response?.data?.code;
    return typeof code === 'string' && (code.startsWith('twoFactor') || code === 'currentPasswordIncorrect')
        ? code
        : null;
}
async function fetchTwoFactorStatus() {
    // requires-feature: twoFactorAuth
    const response = await client_1.api.get('/auth/2fa');
    return response.data;
}
// Step 1: a new secret for the authenticator app. Nothing is protected until
// enableTwoFactor() confirms a code from it.
async function startTwoFactorSetup(currentPassword) {
    // requires-feature: twoFactorAuth
    const response = await client_1.api.post('/auth/2fa/setup', { currentPassword });
    return response.data;
}
// Step 2: answers the recovery codes, which the server never shows again.
async function enableTwoFactor(code) {
    // requires-feature: twoFactorAuth
    const response = await client_1.api.post('/auth/2fa/enable', { code });
    return response.data.recoveryCodes;
}
// `code`: a code from the app or a recovery code.
async function disableTwoFactor(currentPassword, code) {
    // requires-feature: twoFactorAuth
    await client_1.api.post('/auth/2fa/disable', { currentPassword, code });
}
async function regenerateRecoveryCodes(currentPassword, code) {
    // requires-feature: twoFactorAuth
    const response = await client_1.api.post('/auth/2fa/recovery-codes', { currentPassword, code });
    return response.data.recoveryCodes;
}
