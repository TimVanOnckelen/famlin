"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.fetchFamilySettings = fetchFamilySettings;
exports.updateFamilySettings = updateFamilySettings;
exports.setMemberRole = setMemberRole;
exports.removeFamilyMember = removeFamilyMember;
exports.fetchFamilyInvites = fetchFamilyInvites;
exports.createFamilyInvite = createFamilyInvite;
exports.revokeFamilyInvite = revokeFamilyInvite;
exports.fetchFamilyCircles = fetchFamilyCircles;
exports.createFamilyCircle = createFamilyCircle;
exports.updateFamilyCircle = updateFamilyCircle;
exports.deleteFamilyCircle = deleteFamilyCircle;
exports.addFamilyCircleMember = addFamilyCircleMember;
exports.removeFamilyCircleMember = removeFamilyCircleMember;
const client_1 = require("./client");
const base = (groupId) => `/groups/${groupId}`;
async function fetchFamilySettings(groupId) {
    // requires-feature: familyAdmins
    const response = await client_1.api.get(`${base(groupId)}/settings`);
    return response.data;
}
async function updateFamilySettings(groupId, update) {
    // requires-feature: familyAdmins
    const response = await client_1.api.patch(base(groupId), update);
    return response.data;
}
async function setMemberRole(groupId, userId, role) {
    // requires-feature: familyAdmins
    const response = await client_1.api.put(`${base(groupId)}/members/${userId}/role`, { role });
    return response.data;
}
// Also removes the member from every circle in this family. A family admin
// can't remove a server admin or another family admin (403).
async function removeFamilyMember(groupId, userId) {
    // requires-feature: familyAdmins
    await client_1.api.delete(`${base(groupId)}/members/${userId}`);
}
async function fetchFamilyInvites(groupId) {
    // requires-feature: familyAdmins
    const response = await client_1.api.get(`${base(groupId)}/invites`);
    return response.data;
}
async function createFamilyInvite(groupId, data = {}) {
    // requires-feature: familyAdmins
    const response = await client_1.api.post(`${base(groupId)}/invites`, data);
    return response.data;
}
async function revokeFamilyInvite(groupId, inviteId) {
    // requires-feature: familyAdmins
    await client_1.api.delete(`${base(groupId)}/invites/${inviteId}`);
}
async function fetchFamilyCircles(groupId) {
    // requires-feature: familyAdmins
    const response = await client_1.api.get(`${base(groupId)}/circles`);
    return response.data;
}
async function createFamilyCircle(groupId, data) {
    // requires-feature: familyAdmins
    const response = await client_1.api.post(`${base(groupId)}/circles`, data);
    return response.data;
}
async function updateFamilyCircle(groupId, circleId, data) {
    // requires-feature: familyAdmins
    const response = await client_1.api.patch(`${base(groupId)}/circles/${circleId}`, data);
    return response.data;
}
// A circle that still has posts or wiki pages 409s with their counts unless
// `deleteContent` is true, which deletes that content with it.
async function deleteFamilyCircle(groupId, circleId, deleteContent = false) {
    // requires-feature: familyAdmins
    await client_1.api.delete(`${base(groupId)}/circles/${circleId}`, { params: deleteContent ? { deleteContent: true } : undefined });
}
async function addFamilyCircleMember(groupId, circleId, userId) {
    // requires-feature: familyAdmins
    await client_1.api.post(`${base(groupId)}/circles/${circleId}/members`, { userId });
}
async function removeFamilyCircleMember(groupId, circleId, userId) {
    // requires-feature: familyAdmins
    await client_1.api.delete(`${base(groupId)}/circles/${circleId}/members/${userId}`);
}
