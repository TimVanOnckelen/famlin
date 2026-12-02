import type { Prisma } from '@prisma/client'
import { prisma } from '../db.js'
import { isUniqueConstraintViolation } from '../utils/prismaErrors.js'

export const FAMILY_CHAT_KIND = 'FAMILY'
export const PRIVATE_CHAT_KIND = 'PRIVATE'

type DbClient = Prisma.TransactionClient | typeof prisma
type ConversationAccessCacheEntry = { allowed: boolean; expiresAt: number }

const conversationAccessCache = new Map<string, ConversationAccessCacheEntry>()
const CONVERSATION_ACCESS_CACHE_TTL_MS = 30000
const CONVERSATION_ACCESS_CACHE_MAX = 5000

export function privateParticipantKey(userIds: [string, string]): string {
  return [...userIds].sort().join(':')
}

export async function ensureFamilyConversation(groupId: string, db: DbClient = prisma) {
  let conversation = await db.chatConversation.findUnique({
    where: { groupId },
  })
  if (conversation) return conversation

  try {
    conversation = await db.chatConversation.create({
      data: { kind: FAMILY_CHAT_KIND, groupId },
    })
  } catch (error) {
    if (!isUniqueConstraintViolation(error)) throw error
    conversation = await db.chatConversation.findUnique({ where: { groupId } })
    if (!conversation) throw error
  }
  return conversation
}

export async function usersShareFamily(userA: string, userB: string, db: DbClient = prisma): Promise<boolean> {
  const shared = await db.groupMember.findFirst({
    where: {
      userId: userA,
      group: { members: { some: { userId: userB } } },
    },
    select: { id: true },
  })
  return !!shared
}

export async function isVisiblePrivateParticipantSet(
  participantIds: string[],
  userId: string,
  db: DbClient = prisma
): Promise<boolean> {
  if (participantIds.length !== 2 || !participantIds.includes(userId)) return false
  const other = participantIds.find((participantId) => participantId !== userId)
  return !!other && (await usersShareFamily(userId, other, db))
}

export async function visiblePrivateConversationCandidates<T extends { participants: Array<{ userId: string }> }>(
  candidates: T[],
  userId: string,
  db: DbClient = prisma
): Promise<T[]> {
  const participantIds = candidates.flatMap((candidate) => {
    if (
      candidate.participants.length !== 2 ||
      !candidate.participants.some((participant) => participant.userId === userId)
    ) {
      return []
    }
    const other = candidate.participants.find((participant) => participant.userId !== userId)
    return other ? [other.userId] : []
  })
  if (participantIds.length === 0) return []

  const memberships = await db.groupMember.findMany({
    where: { userId },
    select: { groupId: true },
  })
  const groupIds = memberships.map((membership) => membership.groupId)
  if (groupIds.length === 0) return []

  const sharedPeers = await db.groupMember.findMany({
    where: {
      groupId: { in: groupIds },
      userId: { in: [...new Set(participantIds)] },
    },
    select: { userId: true },
    distinct: ['userId'],
  })
  const sharedPeerIds = new Set(sharedPeers.map((peer) => peer.userId))

  return candidates.filter((candidate) => {
    if (
      candidate.participants.length !== 2 ||
      !candidate.participants.some((participant) => participant.userId === userId)
    ) {
      return false
    }
    const other = candidate.participants.find((participant) => participant.userId !== userId)
    return !!other && sharedPeerIds.has(other.userId)
  })
}

export async function findAccessibleConversation(conversationId: string, userId: string, db: DbClient = prisma) {
  const conversation = await db.chatConversation.findUnique({
    where: { id: conversationId },
    include: {
      group: { select: { id: true, name: true, chitchatEnabled: true } },
      participants: {
        include: { user: { select: { id: true, name: true, avatarUrl: true } } },
        orderBy: { joinedAt: 'asc' },
      },
    },
  })
  if (!conversation) return null

  if (conversation.kind === FAMILY_CHAT_KIND) {
    if (!conversation.groupId || !conversation.group?.chitchatEnabled) return null
    const member = await db.groupMember.findUnique({
      where: { groupId_userId: { groupId: conversation.groupId, userId } },
      select: { id: true },
    })
    return member ? conversation : null
  }

  if (conversation.kind !== PRIVATE_CHAT_KIND) return null
  return (await isVisiblePrivateParticipantSet(
    conversation.participants.map((participant) => participant.userId),
    userId,
    db
  ))
    ? conversation
    : null
}

export async function canReadChatConversationUpload(conversationId: string, userId: string): Promise<boolean> {
  const key = `${conversationId}:${userId}`
  const cached = conversationAccessCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.allowed

  const allowed = !!(await findAccessibleConversation(conversationId, userId))
  if (conversationAccessCache.size >= CONVERSATION_ACCESS_CACHE_MAX) {
    const oldest = conversationAccessCache.keys().next().value
    if (oldest !== undefined) conversationAccessCache.delete(oldest)
  }
  conversationAccessCache.set(key, {
    allowed,
    expiresAt: Date.now() + CONVERSATION_ACCESS_CACHE_TTL_MS,
  })
  return allowed
}

export async function visiblePrivateConversationIds(userId: string): Promise<string[]> {
  const conversations = await prisma.chatConversation.findMany({
    where: {
      kind: PRIVATE_CHAT_KIND,
      participants: { some: { userId } },
    },
    select: { id: true, participants: { select: { userId: true } } },
  })
  return (await visiblePrivateConversationCandidates(conversations, userId)).map((conversation) => conversation.id)
}
