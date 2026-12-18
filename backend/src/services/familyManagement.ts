import type { z } from 'zod'
import { prisma } from '../db.js'
import { generateInviteToken, sendInviteEmail } from './invites.js'
import { afterGiftListParticipantsRemoved, giftListsOfUser } from './giftLists.js'
import { MANAGED_CIRCLE_KIND } from './circles.js'
import { isGroupMember } from './groups.js'
import { bindAssetsToScope } from './uploads.js'
import { deleteStoriesWithMedia } from './stories.js'
import { getPostTypeHandler } from './postTypes/registry.js'
import { isRecordNotFound, isUniqueConstraintViolation } from '../utils/prismaErrors.js'
import type {
  adminCreateCircleBodySchema,
  adminUpdateCircleBodySchema,
  adminUpdateGroupBodySchema,
  createInviteBodySchema,
  groupMemberRoleSchema,
} from '../types.js'

// Family management shared by the server-admin routes (routes/admin.ts) and
// the family-admin routes (routes/familyAdmin.ts): one implementation, two
// authorization front doors. Failures throw ManagementError, which app.ts's
// error handler translates (status + errors.<key> + any extra fields).
export class ManagementError extends Error {
  constructor(
    readonly status: number,
    readonly key: string,
    readonly extra: Record<string, unknown> = {}
  ) {
    super(key)
  }
}

// An empty array means "all types", so only unknown ids are rejected.
export function assertKnownPostTypes(ids: string[] | undefined) {
  if (ids?.some((id) => !getPostTypeHandler(id))) throw new ManagementError(400, 'unknownPostType')
}

export async function updateGroup(id: string, body: z.infer<typeof adminUpdateGroupBodySchema>) {
  assertKnownPostTypes(body.allowedPostTypes)
  try {
    return await prisma.$transaction(async (tx) => {
      const updated = await tx.group.update({
        where: { id },
        data: {
          name: body.name,
          description: body.description,
          // Omitted = unchanged; an explicit [] resets to "all allowed".
          ...(body.allowedPostTypes ? { allowedPostTypes: body.allowedPostTypes } : {}),
          ...(body.chitchatEnabled !== undefined ? { chitchatEnabled: body.chitchatEnabled } : {}),
          ...(body.storiesEnabled !== undefined ? { storiesEnabled: body.storiesEnabled } : {}),
        },
      })
      // Turning chat on makes sure the family's conversation exists, whether a
      // server admin or a family admin flipped the switch.
      if (body.chitchatEnabled === true) {
        await tx.chatConversation.createMany({ data: [{ kind: 'FAMILY', groupId: id }], skipDuplicates: true })
      }
      return updated
    })
  } catch (err) {
    if (isRecordNotFound(err)) throw new ManagementError(404, 'groupNotFound')
    throw err
  }
}

export async function setMemberRole(groupId: string, userId: string, role: z.infer<typeof groupMemberRoleSchema>) {
  try {
    await prisma.groupMember.update({ where: { groupId_userId: { groupId, userId } }, data: { role } })
    return { userId, role }
  } catch (err) {
    if (isRecordNotFound(err)) throw new ManagementError(404, 'memberNotFound')
    throw err
  }
}

// A family admin may not remove server admins or other family admins; a
// server admin (who skips this check) may remove anyone. A missing member
// passes here and 404s in removeGroupMember.
export async function assertMemberRemovableByFamilyAdmin(groupId: string, userId: string) {
  const member = await prisma.groupMember.findUnique({
    where: { groupId_userId: { groupId, userId } },
    select: { role: true, user: { select: { isAdmin: true } } },
  })
  if (member && (member.role === 'ADMIN' || member.user.isAdmin)) throw new ManagementError(403, 'cannotRemoveAdmin')
}

export async function removeGroupMember(groupId: string, userId: string, actorId: string) {
  try {
    // Removing someone from the family also removes them from every Circle
    // inside it. A Circle only ever narrows group membership, so a circle
    // membership that outlives the group membership behind it would grant
    // access the outer boundary has already revoked — the removed member
    // would keep reading that circle's posts and, worse, its photos by
    // direct /uploads/ URL.
    //
    // This has to be an application-level cascade: CircleMember has no
    // foreign key to GroupMember (they're independent join tables keyed on
    // the same userId), so the database can't express it. One transaction,
    // so a failure can't leave the memberships out of step.
    //
    // Their posts and comments in those circles stay, matching the existing
    // rule that removing a group member leaves their content visible to the
    // remaining members.
    // Gift lists in this family lose them as a participant too (their hidden
    // circles are Circles): collected first so their draws can be redone,
    // and the ones they started (no hand-over) deleted.
    const giftLists = await giftListsOfUser(userId, groupId)
    await prisma.$transaction(async (tx) => {
      await tx.circleMember.deleteMany({ where: { userId, circle: { groupId } } })
      await tx.groupMember.delete({ where: { groupId_userId: { groupId, userId } } })
    })
    await afterGiftListParticipantsRemoved(giftLists, actorId)
    return { success: true }
  } catch (err) {
    if (isRecordNotFound(err)) throw new ManagementError(404, 'memberNotFound')
    throw err
  }
}

// Invites: single-use links that let someone join a group without an
// existing account or an allowedEmails entry.
export async function listInvites(groupId: string, origin: string) {
  const invites = await prisma.invite.findMany({
    where: { groupId },
    orderBy: { createdAt: 'desc' },
    include: {
      usedBy: { select: { id: true, name: true, avatarUrl: true } },
      createdBy: { select: { id: true, name: true } },
    },
  })
  return invites.map((invite) => ({ ...invite, link: `${origin}/invite/${invite.token}` }))
}

export async function createInvite(
  groupId: string,
  body: z.infer<typeof createInviteBodySchema>,
  inviter: { id: string; name: string },
  origin: string
) {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { name: true } })
  if (!group) throw new ManagementError(404, 'groupNotFound')

  const invite = await prisma.invite.create({
    data: {
      token: generateInviteToken(),
      groupId,
      email: body.email?.toLowerCase(),
      expiresAt: body.expiresInDays ? new Date(Date.now() + body.expiresInDays * 24 * 60 * 60 * 1000) : null,
      createdById: inviter.id,
    },
  })

  const link = `${origin}/invite/${invite.token}`

  if (invite.email) {
    // Best-effort: doesn't fail the request if SMTP isn't configured.
    sendInviteEmail({ email: invite.email, groupName: group.name, inviterName: inviter.name, link })
  }

  return { ...invite, link }
}

// `groupId` scopes the lookup for the family-admin route, which must not
// reach another family's invites.
export async function revokeInvite(id: string, groupId?: string) {
  const { count } = await prisma.invite.deleteMany({ where: { id, ...(groupId ? { groupId } : {}) } })
  if (count === 0) throw new ManagementError(404, 'inviteNotFound')
  return { success: true }
}

// --- Family Circles ---------------------------------------------------------
// Management only: enumerating every circle in a group does not extend to
// reading a circle's content. Every circle lookup takes `groupId` so the
// family-admin routes can't touch another family's circles; the admin routes
// address circles by id alone and pass undefined.

const circleCounts = { _count: { select: { members: true, posts: true } } } as const

function withCounts<T extends { _count: { members: number; posts: number } }>({ _count, ...circle }: T) {
  return { ...circle, memberCount: _count.members, postCount: _count.posts }
}

export async function listCircles(groupId: string) {
  // Family Circles only — a gift list's hidden audience circle is owned by
  // its starter, not by admins (services/giftLists.ts).
  const circles = await prisma.circle.findMany({
    where: { groupId, kind: MANAGED_CIRCLE_KIND },
    include: {
      ...circleCounts,
      members: {
        include: {
          user: { select: { id: true, email: true, name: true, avatarUrl: true, isAdmin: true, passwordHash: true } },
        },
        orderBy: { joinedAt: 'asc' },
      },
    },
    orderBy: { name: 'asc' },
  })

  return circles.map(({ members, ...circle }) => ({
    ...withCounts(circle),
    members: members.map(({ user: { passwordHash, ...user }, joinedAt }) => ({
      ...user,
      hasPassword: !!passwordHash,
      joinedAt,
    })),
  }))
}

export async function createCircle(
  groupId: string,
  body: z.infer<typeof adminCreateCircleBodySchema>,
  actorId: string
) {
  const group = await prisma.group.findUnique({ where: { id: groupId }, select: { id: true } })
  if (!group) throw new ManagementError(404, 'groupNotFound')

  // A Circle narrows group membership, so every seeded member must already
  // be in the group — otherwise the circle would grant access to someone
  // the outer boundary excludes.
  const userIds = [...new Set(body.userIds ?? [])]
  if (userIds.length > 0) {
    const memberships = await prisma.groupMember.findMany({
      where: { groupId, userId: { in: userIds } },
      select: { userId: true },
    })
    if (memberships.length !== userIds.length) throw new ManagementError(400, 'circleMemberNotInGroup')
  }

  const circle = await prisma.circle.create({
    data: {
      groupId,
      name: body.name,
      description: body.description ?? null,
      avatarUrl: body.avatarUrl ?? null,
      createdById: actorId,
      members: { create: userIds.map((userId) => ({ userId })) },
    },
    include: circleCounts,
  })

  // The circle's own avatar is readable by anyone who can see the circle,
  // so it binds to the circle's group rather than to the circle itself —
  // scoping it to the circle would be circular (you'd need to be a member
  // to load the picture identifying the circle).
  if (body.avatarUrl) await bindAssetsToScope([body.avatarUrl], { groupIds: [groupId] }, actorId)

  return withCounts(circle)
}

export async function updateCircle(
  circleId: string,
  body: z.infer<typeof adminUpdateCircleBodySchema>,
  actorId: string,
  groupId?: string
) {
  try {
    const circle = await prisma.circle.update({
      where: { id: circleId, kind: MANAGED_CIRCLE_KIND, ...(groupId ? { groupId } : {}) },
      data: {
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...('description' in body ? { description: body.description ?? null } : {}),
        ...('avatarUrl' in body ? { avatarUrl: body.avatarUrl ?? null } : {}),
      },
      include: circleCounts,
    })

    if (body.avatarUrl) await bindAssetsToScope([body.avatarUrl], { groupIds: [circle.groupId] }, actorId)

    return withCounts(circle)
  } catch (err) {
    if (isRecordNotFound(err)) throw new ManagementError(404, 'circleNotFound')
    throw err
  }
}

// Deleting a circle permanently deletes its posts (and, through Post's own
// cascades, their comments/likes/favorites). There is no restore and no
// "move the content back to the whole family" fallback — silently widening
// an audience is exactly what this feature exists to prevent.
//
// Because an admin outside the circle cannot read that content, a non-empty
// circle is refused unless the caller explicitly passes ?deleteContent=true.
// The 409 carries the counts so the UI can say how much is about to be
// destroyed — numbers, never the content itself.
export async function deleteCircle(circleId: string, deleteContent: boolean, groupId?: string) {
  const circle = await prisma.circle.findUnique({
    where: { id: circleId, kind: MANAGED_CIRCLE_KIND, ...(groupId ? { groupId } : {}) },
    select: { id: true, _count: { select: { posts: true, wikiPages: true } } },
  })
  if (!circle) throw new ManagementError(404, 'circleNotFound')

  // Circle-private wiki pages cascade with the circle too (they must never
  // fall back to family-wide), so they count as content needing consent.
  const { posts: postCount, wikiPages: wikiPageCount } = circle._count
  if ((postCount > 0 || wikiPageCount > 0) && !deleteContent) {
    throw new ManagementError(409, 'circleNotEmpty', { postCount, wikiPageCount })
  }

  // The circle's stories cascade with it; delete them explicitly first so
  // their photos leave the disk too instead of lingering as unreadable
  // orphans (a dangling Upload.circleId matches nobody).
  await deleteStoriesWithMedia({ circleId })
  await prisma.circle.delete({ where: { id: circleId } })

  return { success: true, deletedPostCount: postCount, deletedWikiPageCount: wikiPageCount }
}

export async function addCircleMember(circleId: string, userId: string, groupId?: string) {
  const circle = await prisma.circle.findUnique({
    where: { id: circleId, kind: MANAGED_CIRCLE_KIND, ...(groupId ? { groupId } : {}) },
    select: { groupId: true },
  })
  if (!circle) throw new ManagementError(404, 'circleNotFound')

  // Same rule as seeding at creation: a circle can only ever narrow the
  // group, never grant access to a non-member of it.
  if (!(await isGroupMember(circle.groupId, userId))) throw new ManagementError(400, 'circleMemberNotInGroup')

  try {
    await prisma.circleMember.create({ data: { circleId, userId } })
  } catch (err) {
    if (isUniqueConstraintViolation(err)) throw new ManagementError(409, 'userAlreadyCircleMember')
    throw err
  }
  return { success: true }
}

// Removing someone from a circle revokes their access to its posts and media
// immediately: every read path re-resolves circle membership per request.
// Their posts in the circle stay, mirroring group member removal.
export async function removeCircleMember(circleId: string, userId: string, groupId?: string) {
  const { count } = await prisma.circleMember.deleteMany({
    where: { circleId, userId, circle: { kind: MANAGED_CIRCLE_KIND, ...(groupId ? { groupId } : {}) } },
  })
  if (count === 0) throw new ManagementError(404, 'circleMemberNotFound')
  return { success: true }
}
