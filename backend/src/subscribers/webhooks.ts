import { onDomainEvent } from '../events.js'
import { prisma } from '../db.js'
import { enqueueWebhookDelivery } from '../services/webhooks/queue.js'
import type { WebhookEvent } from '../services/webhooks/events.js'
import { GIFT_LIST_POST_TYPE } from '../services/giftLists.js'

// Turns domain events into queued webhook deliveries (issue #500). ID-only
// payloads, one delivery per enabled webhook bound to the affected family.
//
// FAIL CLOSED: a post with a circleId (and so every gift list, whose hidden
// participant circle is one) never produces a delivery — even an id would
// reveal the post exists. Where the bus event doesn't say which audience the
// content has, it's read from the database, and a row that can't be read (or
// is gone) is skipped. This handler only inserts queue rows; the sending
// happens in the worker, so it never does network I/O.

let registered = false

async function fanOut(event: WebhookEvent, groupId: string, data: Record<string, unknown>): Promise<void> {
  const hooks = await prisma.webhook.findMany({
    where: { groupId, enabled: true, events: { has: event } },
    select: { id: true },
  })
  for (const hook of hooks) await enqueueWebhookDelivery(hook.id, event, groupId, data)
}

// Whole-family posts only: the row must exist, have no circle, and not be a
// gift list.
async function publicPosts(postIds: string[]) {
  if (postIds.length === 0) return new Map<string, { id: string; groupId: string; type: string }>()
  const rows = await prisma.post.findMany({
    where: { id: { in: postIds }, circleId: null, type: { not: GIFT_LIST_POST_TYPE } },
    select: { id: true, groupId: true, type: true },
  })
  return new Map(rows.map((r) => [r.id, r]))
}

function guarded<K extends Parameters<typeof onDomainEvent>[0]>(
  event: K,
  handler: Parameters<typeof onDomainEvent<K>>[1]
): void {
  onDomainEvent(event, async (payload) => {
    try {
      await handler(payload)
    } catch (err) {
      console.error(`Webhook subscriber failed for ${event}`, err)
    }
  })
}

export function registerWebhookSubscriber(): void {
  // Same idempotency guard as the notifications subscriber: the handler
  // registry is module-global and buildApp() runs once per test file.
  if (registered) return
  registered = true

  guarded('post.created', async (event) => {
    if (event.circleId || event.type === GIFT_LIST_POST_TYPE) return
    const posts = await publicPosts(event.posts.map((p) => p.postId))
    for (const p of event.posts) {
      const row = posts.get(p.postId)
      if (!row) continue
      await fanOut('post.created', row.groupId, { postId: row.id, postType: row.type, actorId: event.authorId })
    }
  })

  guarded('post.updated', async (event) => {
    if (event.circleId || event.type === GIFT_LIST_POST_TYPE) return
    for (const p of event.posts) {
      await fanOut('post.updated', p.groupId, { postId: p.postId, postType: event.type, actorId: event.actorId })
    }
  })

  // The rows are already gone, so the event itself carries the audience.
  guarded('post.deleted', async (event) => {
    if (event.circleId || event.type === GIFT_LIST_POST_TYPE) return
    for (const p of event.posts) await fanOut('post.deleted', p.groupId, { postId: p.postId })
  })

  guarded('comment.created', async (event) => {
    // A trip check-in is one comment copy per sibling group.
    const targets = event.checkinTargets ?? [
      { commentId: event.commentId, postId: event.postId, groupId: event.groupId },
    ]
    const posts = await publicPosts(targets.map((t) => t.postId))
    for (const target of targets) {
      const row = posts.get(target.postId)
      if (!row) continue
      await fanOut('comment.created', row.groupId, {
        commentId: target.commentId,
        postId: row.id,
        postType: row.type,
        actorId: event.authorId,
      })
    }
  })

  guarded('reaction.added', async (event) => {
    const row = (await publicPosts([event.postId])).get(event.postId)
    if (!row) return
    await fanOut('reaction.added', row.groupId, {
      postId: row.id,
      commentId: event.commentId,
      postType: row.type,
      reactionType: event.reactionType,
      actorId: event.reactorId,
    })
  })

  guarded('event.rsvp', async (event) => {
    if (event.circleId) return
    const row = (await publicPosts([event.postId])).get(event.postId)
    if (!row) return
    await fanOut('event.rsvp', row.groupId, {
      postId: row.id,
      postType: row.type,
      response: event.response,
      actorId: event.userId,
    })
  })

  guarded('member.joined', async (event) => {
    await fanOut('member.joined', event.groupId, { userId: event.userId })
  })

  guarded('story.created', async (event) => {
    if (event.circleId) return
    const rows = await prisma.story.findMany({
      where: { id: { in: event.stories.map((s) => s.storyId) }, circleId: null },
      select: { id: true, groupId: true },
    })
    for (const row of rows) await fanOut('story.created', row.groupId, { storyId: row.id, actorId: event.authorId })
  })
}
