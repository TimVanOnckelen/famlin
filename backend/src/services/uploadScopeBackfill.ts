import { prisma } from '../db.js'
import { invalidateUploadCache } from './uploads.js'
import { uploadKeysIn } from './mediaMirror.js'

// Issue #184, step 5a: gives every upload that is still on the legacy,
// readable-by-anyone path an audience derived from the content that uses it.
//
// Two kinds of upload are on that path (see canReadUpload in uploads.ts):
//   - no Upload row at all: files written before the table existed;
//   - a "legacy bound" row: bound before group scoping existed, so it has no
//     groups, no circle, isn't server-wide and isn't a chat attachment.
// Both are readable by every signed-in user. This job finds every place an
// /uploads/ path is stored, works out who can already see that place, and
// records exactly that audience — never narrower, so nobody who can see a
// post today loses its photo, and never wider than what references it.
//
// What it deliberately leaves alone:
//   - uploads nothing references (orphans): there is no audience to derive.
//     They stay readable until the fail-closed release (#184 step 5b).
//   - uploads used both in a private conversation and elsewhere: no single
//     scope covers both audiences, so they stay on the legacy path and are
//     counted as `ambiguous`.
//   - every row that already has a scope, and unbound drafts.
//
// It is idempotent: a second run finds nothing to do. It runs at boot and
// daily (server.ts), so an archive restored from an older server is covered
// too. Fail-closed enforcement for whatever is left is a separate release.

// Where an upload is referenced, as the audience that place has.
export type UploadReference =
  | { kind: 'server' }
  | { kind: 'group'; groupId: string; circleId: string | null }
  | { kind: 'conversation'; conversationId: string; participantUserIds: string[] }

export type BackfillScope =
  | { serverWide: true }
  | { groupIds: string[]; circleId: string | null }
  | { chatConversationId: string; participantUserIds: string[] }

// The narrowest single scope that still covers every reference, or null when
// no such scope exists. Exported for unit tests.
export function scopeForReferences(refs: UploadReference[]): BackfillScope | null {
  if (refs.length === 0) return null
  // An avatar is shown to anyone who can see its owner, i.e. everyone.
  if (refs.some((ref) => ref.kind === 'server')) return { serverWide: true }

  const conversations = refs.filter((ref) => ref.kind === 'conversation')
  if (conversations.length > 0) {
    const ids = new Set(conversations.map((ref) => ref.conversationId))
    if (ids.size > 1 || conversations.length !== refs.length) return null
    const first = conversations[0]
    const participants = new Set(conversations.flatMap((ref) => ref.participantUserIds))
    return { chatConversationId: first.conversationId, participantUserIds: [...participants].sort() }
  }

  const groupRefs = refs.filter((ref) => ref.kind === 'group')
  const groupIds = [...new Set(groupRefs.map((ref) => ref.groupId))].sort()
  const circles = new Set(groupRefs.map((ref) => ref.circleId))
  // Used only inside one circle: that circle's members. A circle row can
  // carry a single circle, so a file shared between two circles, or between
  // a circle and its whole family, falls back to the families involved —
  // still covering every reader, and far narrower than the whole server.
  if (circles.size === 1 && groupIds.length === 1) {
    const [circleId] = circles
    return { groupIds, circleId: circleId ?? null }
  }
  return { groupIds, circleId: null }
}

const BATCH = 1000

// Pages through a table by id so a large instance is never loaded whole.
async function eachBatch<T extends { id: string }>(
  load: (args: { take: number; skip?: number; cursor?: { id: string }; orderBy: { id: 'asc' } }) => Promise<T[]>,
  visit: (row: T) => void
): Promise<void> {
  let cursor: string | undefined
  for (;;) {
    const rows = await load({
      take: BATCH,
      orderBy: { id: 'asc' },
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
    })
    rows.forEach(visit)
    if (rows.length < BATCH) return
    cursor = rows[rows.length - 1].id
  }
}

type Collected = Map<string, { refs: UploadReference[]; uploaderId: string | null }>

// Every place an /uploads/ path is stored (the list in schema.prisma's Upload
// comment, plus stories, gift-list wishes, wiki pages and circle avatars).
// Keep it in step with privateUploadKeys() in mediaMirror.ts.
export async function collectUploadReferences(): Promise<Collected> {
  const found: Collected = new Map()
  const add = (value: unknown, ref: UploadReference, userId: string | null) => {
    for (const key of uploadKeysIn(value)) {
      const entry = found.get(key)
      if (entry) {
        entry.refs.push(ref)
        entry.uploaderId ??= userId
      } else {
        found.set(key, { refs: [ref], uploaderId: userId })
      }
    }
  }

  await eachBatch(
    (args) =>
      prisma.user.findMany({ ...args, where: { avatarUrl: { not: null } }, select: { id: true, avatarUrl: true } }),
    (user) => add(user.avatarUrl, { kind: 'server' }, user.id)
  )
  await eachBatch(
    (args) =>
      prisma.circle.findMany({
        ...args,
        where: { avatarUrl: { not: null } },
        select: { id: true, groupId: true, avatarUrl: true, createdById: true },
      }),
    // Bound to the circle's family, like familyManagement.ts does.
    (circle) => add(circle.avatarUrl, { kind: 'group', groupId: circle.groupId, circleId: null }, circle.createdById)
  )
  await eachBatch(
    (args) =>
      prisma.post.findMany({
        ...args,
        select: { id: true, authorId: true, groupId: true, circleId: true, uploadedAssetUrls: true, typeData: true },
      }),
    (post) =>
      add(
        [post.uploadedAssetUrls, post.typeData],
        { kind: 'group', groupId: post.groupId, circleId: post.circleId },
        post.authorId
      )
  )
  await eachBatch(
    (args) =>
      prisma.comment.findMany({
        ...args,
        select: {
          id: true,
          authorId: true,
          attachmentUrl: true,
          attachmentUrls: true,
          assetUrl: true,
          metadata: true,
          post: { select: { groupId: true, circleId: true } },
        },
      }),
    (comment) =>
      add(
        [comment.attachmentUrl, comment.attachmentUrls, comment.assetUrl, comment.metadata],
        { kind: 'group', groupId: comment.post.groupId, circleId: comment.post.circleId },
        comment.authorId
      )
  )
  await eachBatch(
    (args) =>
      prisma.story.findMany({
        ...args,
        select: { id: true, authorId: true, groupId: true, circleId: true, imageUrl: true },
      }),
    (story) => add(story.imageUrl, { kind: 'group', groupId: story.groupId, circleId: story.circleId }, story.authorId)
  )
  await eachBatch(
    (args) =>
      prisma.giftListItem.findMany({
        ...args,
        where: { photoUrl: { not: null } },
        select: { id: true, ownerId: true, photoUrl: true, post: { select: { groupId: true, circleId: true } } },
      }),
    (item) =>
      add(item.photoUrl, { kind: 'group', groupId: item.post.groupId, circleId: item.post.circleId }, item.ownerId)
  )
  await eachBatch(
    (args) =>
      prisma.wikiPage.findMany({
        ...args,
        select: { id: true, groupId: true, circleId: true, content: true, createdById: true },
      }),
    (page) => add(page.content, { kind: 'group', groupId: page.groupId, circleId: page.circleId }, page.createdById)
  )
  await eachBatch(
    (args) =>
      prisma.chatMessage.findMany({
        ...args,
        where: { attachmentUrl: { not: null } },
        select: {
          id: true,
          authorId: true,
          attachmentUrl: true,
          conversation: {
            select: { id: true, kind: true, groupId: true, participants: { select: { userId: true } } },
          },
        },
      }),
    (message) => {
      const { conversation } = message
      const ref: UploadReference =
        conversation.kind === 'FAMILY' && conversation.groupId
          ? { kind: 'group', groupId: conversation.groupId, circleId: null }
          : {
              kind: 'conversation',
              conversationId: conversation.id,
              participantUserIds: conversation.participants.map((p) => p.userId),
            }
      add(message.attachmentUrl, ref, message.authorId)
    }
  )
  return found
}

export type UploadScopeBackfillResult = {
  created: number
  scoped: number
  ambiguous: number
}

function rowData(scope: BackfillScope) {
  const base = {
    bound: true,
    serverWide: false,
    circleId: null as string | null,
    groupIds: [] as string[],
    chatConversationId: null as string | null,
    participantUserIds: [] as string[],
  }
  if ('serverWide' in scope) return { ...base, serverWide: true }
  if ('chatConversationId' in scope) {
    return { ...base, chatConversationId: scope.chatConversationId, participantUserIds: scope.participantUserIds }
  }
  return { ...base, groupIds: scope.groupIds, circleId: scope.circleId }
}

// The condition that makes a row "legacy bound". Repeated in every update's
// WHERE so a row scoped concurrently (an edit re-binding it while the job
// runs) is never overwritten.
const LEGACY_BOUND = {
  bound: true,
  serverWide: false,
  circleId: null,
  chatConversationId: null,
  groupIds: { isEmpty: true },
  participantUserIds: { isEmpty: true },
} as const

export async function runUploadScopeBackfill(): Promise<UploadScopeBackfillResult> {
  const result: UploadScopeBackfillResult = { created: 0, scoped: 0, ambiguous: 0 }
  const references = await collectUploadReferences()
  const keys = [...references.keys()]
  // Every referencing id below comes from a live row, except createdById on
  // circles and wiki pages (SetNull keeps them valid too) — checked anyway,
  // since uploaderId is a foreign key and one bad id would fail the batch.
  const candidateIds = new Set<string>()
  for (const entry of references.values()) if (entry.uploaderId) candidateIds.add(entry.uploaderId)
  const users = await prisma.user.findMany({ where: { id: { in: [...candidateIds] } }, select: { id: true } })
  const userIds = new Set(users.map((user) => user.id))

  for (let i = 0; i < keys.length; i += BATCH) {
    const batch = keys.slice(i, i + BATCH)
    const existing = await prisma.upload.findMany({
      where: { assetKey: { in: batch } },
      select: {
        assetKey: true,
        bound: true,
        serverWide: true,
        circleId: true,
        chatConversationId: true,
        groupIds: true,
        participantUserIds: true,
        motionAssetKey: true,
      },
    })
    const rows = new Map(existing.map((row) => [row.assetKey, row]))
    // A Live Photo's motion clip is authorized through its photo's row
    // (canReadUpload), so it never needs a scope of its own.
    const motionKeys = new Set(existing.map((row) => row.motionAssetKey).filter((key): key is string => !!key))
    const touched: string[] = []

    for (const assetKey of batch) {
      if (motionKeys.has(assetKey)) continue
      const row = rows.get(assetKey)
      const isLegacy =
        !row ||
        (row.bound &&
          !row.serverWide &&
          !row.circleId &&
          !row.chatConversationId &&
          row.groupIds.length === 0 &&
          row.participantUserIds.length === 0)
      if (!isLegacy) continue

      const entry = references.get(assetKey)!
      const scope = scopeForReferences(entry.refs)
      if (!scope) {
        result.ambiguous++
        continue
      }
      const data = rowData(scope)
      if (!row) {
        const uploaderId = entry.uploaderId && userIds.has(entry.uploaderId) ? entry.uploaderId : null
        // skipDuplicates: a fresh upload may have created the row meanwhile,
        // and that one's own scope wins.
        const { count } = await prisma.upload.createMany({
          data: [{ assetKey, uploaderId, ...data }],
          skipDuplicates: true,
        })
        result.created += count
      } else {
        const { count } = await prisma.upload.updateMany({ where: { assetKey, ...LEGACY_BOUND }, data })
        result.scoped += count
      }
      touched.push(assetKey)
    }
    invalidateUploadCache(touched)
  }
  return result
}
