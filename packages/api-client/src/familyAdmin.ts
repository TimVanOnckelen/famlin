import { api } from './client'
import type { Circle, GroupMemberRole } from './types'
import type { GroupMember } from './groups'

// Family-admin calls (issue #514, server feature `familyAdmins`): a family's
// own admins — or a server admin — manage that one family. Session-only on
// the server; failures (403 not an admin, 409 circle not empty with
// postCount/wikiPageCount, ...) surface as thrown axios errors.

export interface FamilySettings {
  id: string
  name: string
  description: string | null
  chitchatEnabled: boolean
  storiesEnabled: boolean
  // The raw stored list; empty means every post type is allowed.
  allowedPostTypes: string[]
  // Every post type id the server registers.
  postTypes: string[]
}

export type FamilySettingsUpdate = Partial<
  Pick<FamilySettings, 'name' | 'description' | 'chitchatEnabled' | 'storiesEnabled' | 'allowedPostTypes'>
>

export interface FamilyInvite {
  id: string
  token: string
  link: string
  email: string | null
  expiresAt: string | null
  usedAt: string | null
  createdAt: string
  createdBy: { id: string; name: string } | null
  usedBy?: { id: string; name: string; avatarUrl?: string | null } | null
}

// A circle as managed by an admin: every circle in the family, whether or
// not you are in it. `members` is only present when listing.
export interface FamilyCircle extends Circle {
  postCount: number
  members?: (GroupMember & { hasPassword: boolean })[]
}

export interface FamilyCircleInput {
  name?: string
  description?: string | null
  avatarUrl?: string | null
}

const base = (groupId: string) => `/groups/${groupId}`

export async function fetchFamilySettings(groupId: string): Promise<FamilySettings> {
  // requires-feature: familyAdmins
  const response = await api.get<FamilySettings>(`${base(groupId)}/settings`)
  return response.data
}

export async function updateFamilySettings(groupId: string, update: FamilySettingsUpdate): Promise<FamilySettings> {
  // requires-feature: familyAdmins
  const response = await api.patch<FamilySettings>(base(groupId), update)
  return response.data
}

export async function setMemberRole(
  groupId: string,
  userId: string,
  role: GroupMemberRole
): Promise<{ userId: string; role: GroupMemberRole }> {
  // requires-feature: familyAdmins
  const response = await api.put(`${base(groupId)}/members/${userId}/role`, { role })
  return response.data
}

// Also removes the member from every circle in this family. A family admin
// can't remove a server admin or another family admin (403).
export async function removeFamilyMember(groupId: string, userId: string): Promise<void> {
  // requires-feature: familyAdmins
  await api.delete(`${base(groupId)}/members/${userId}`)
}

export async function fetchFamilyInvites(groupId: string): Promise<FamilyInvite[]> {
  // requires-feature: familyAdmins
  const response = await api.get<FamilyInvite[]>(`${base(groupId)}/invites`)
  return response.data
}

export async function createFamilyInvite(
  groupId: string,
  data: { email?: string; expiresInDays?: number } = {}
): Promise<FamilyInvite> {
  // requires-feature: familyAdmins
  const response = await api.post<FamilyInvite>(`${base(groupId)}/invites`, data)
  return response.data
}

export async function revokeFamilyInvite(groupId: string, inviteId: string): Promise<void> {
  // requires-feature: familyAdmins
  await api.delete(`${base(groupId)}/invites/${inviteId}`)
}

export async function fetchFamilyCircles(groupId: string): Promise<FamilyCircle[]> {
  // requires-feature: familyAdmins
  const response = await api.get<FamilyCircle[]>(`${base(groupId)}/circles`)
  return response.data
}

export async function createFamilyCircle(
  groupId: string,
  data: FamilyCircleInput & { name: string; userIds?: string[] }
): Promise<FamilyCircle> {
  // requires-feature: familyAdmins
  const response = await api.post<FamilyCircle>(`${base(groupId)}/circles`, data)
  return response.data
}

export async function updateFamilyCircle(
  groupId: string,
  circleId: string,
  data: FamilyCircleInput
): Promise<FamilyCircle> {
  // requires-feature: familyAdmins
  const response = await api.patch<FamilyCircle>(`${base(groupId)}/circles/${circleId}`, data)
  return response.data
}

// A circle that still has posts or wiki pages 409s with their counts unless
// `deleteContent` is true, which deletes that content with it.
export async function deleteFamilyCircle(groupId: string, circleId: string, deleteContent = false): Promise<void> {
  // requires-feature: familyAdmins
  await api.delete(`${base(groupId)}/circles/${circleId}`, {
    params: deleteContent ? { deleteContent: true } : undefined,
  })
}

export async function addFamilyCircleMember(groupId: string, circleId: string, userId: string): Promise<void> {
  // requires-feature: familyAdmins
  await api.post(`${base(groupId)}/circles/${circleId}/members`, { userId })
}

export async function removeFamilyCircleMember(groupId: string, circleId: string, userId: string): Promise<void> {
  // requires-feature: familyAdmins
  await api.delete(`${base(groupId)}/circles/${circleId}/members/${userId}`)
}
