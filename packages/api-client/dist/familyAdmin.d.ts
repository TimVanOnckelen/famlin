import type { Circle, GroupMemberRole } from './types';
import type { GroupMember } from './groups';
export interface FamilySettings {
    id: string;
    name: string;
    description: string | null;
    chitchatEnabled: boolean;
    storiesEnabled: boolean;
    allowedPostTypes: string[];
    postTypes: string[];
}
export type FamilySettingsUpdate = Partial<Pick<FamilySettings, 'name' | 'description' | 'chitchatEnabled' | 'storiesEnabled' | 'allowedPostTypes'>>;
export interface FamilyInvite {
    id: string;
    token: string;
    link: string;
    email: string | null;
    expiresAt: string | null;
    usedAt: string | null;
    createdAt: string;
    createdBy: {
        id: string;
        name: string;
    } | null;
    usedBy?: {
        id: string;
        name: string;
        avatarUrl?: string | null;
    } | null;
}
export interface FamilyCircle extends Circle {
    postCount: number;
    members?: (GroupMember & {
        hasPassword: boolean;
    })[];
}
export interface FamilyCircleInput {
    name?: string;
    description?: string | null;
    avatarUrl?: string | null;
}
export declare function fetchFamilySettings(groupId: string): Promise<FamilySettings>;
export declare function updateFamilySettings(groupId: string, update: FamilySettingsUpdate): Promise<FamilySettings>;
export declare function setMemberRole(groupId: string, userId: string, role: GroupMemberRole): Promise<{
    userId: string;
    role: GroupMemberRole;
}>;
export declare function removeFamilyMember(groupId: string, userId: string): Promise<void>;
export declare function fetchFamilyInvites(groupId: string): Promise<FamilyInvite[]>;
export declare function createFamilyInvite(groupId: string, data?: {
    email?: string;
    expiresInDays?: number;
}): Promise<FamilyInvite>;
export declare function revokeFamilyInvite(groupId: string, inviteId: string): Promise<void>;
export declare function fetchFamilyCircles(groupId: string): Promise<FamilyCircle[]>;
export declare function createFamilyCircle(groupId: string, data: FamilyCircleInput & {
    name: string;
    userIds?: string[];
}): Promise<FamilyCircle>;
export declare function updateFamilyCircle(groupId: string, circleId: string, data: FamilyCircleInput): Promise<FamilyCircle>;
export declare function deleteFamilyCircle(groupId: string, circleId: string, deleteContent?: boolean): Promise<void>;
export declare function addFamilyCircleMember(groupId: string, circleId: string, userId: string): Promise<void>;
export declare function removeFamilyCircleMember(groupId: string, circleId: string, userId: string): Promise<void>;
