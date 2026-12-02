// Typed in-process domain events. Routes emit facts about what happened
// (post created, reaction added, ...) and subscribers (src/subscribers/)
// decide what those facts mean — notifications today, other integrations
// later — so a route never depends on any consumer of its events.
//
// Emission is deliberately fire-and-forget: every handler runs detached from
// the request that emitted the event, and a throwing handler is logged and
// swallowed. A broken subscriber must never fail (or slow down) the user
// action that triggered it — emit only after the triggering write has
// committed.

export interface DomainEvents {
  'post.created': {
    // One entry per Post row the write created — a single-group post emits
    // one, a cross-post (see routes/posts.ts's POST / fan-out) emits one per
    // target group, all sharing the rest of this payload. Lets the
    // notifications subscriber notify a recipient who's in several target
    // groups exactly once instead of once per group.
    posts: Array<{ postId: string; groupId: string; groupName: string }>
    authorId: string
    authorName: string
    content: string | null
    // Shared by every sibling post a single create call produces (same
    // convention as `content` above) — lets the notifications subscriber
    // auto-post a SYSTEM_MILESTONE chitchat message per target group without
    // re-fetching the post.
    type: string
    milestoneTag: string | null
    // The audience of the created post(s) — null for a whole-family post.
    // Cross-posts are never circle-scoped, so one value covers every entry
    // in `posts` above (same convention as `content`/`type`).
    circleId: string | null
  }
  // An edit of a post (routes/posts.ts). One entry per row the edit touched —
  // an author's edit of a cross-post covers every sibling. circleId is the
  // audience (null = whole group), read before the write.
  'post.updated': {
    posts: Array<{ postId: string; groupId: string }>
    type: string
    circleId: string | null
    actorId: string
  }
  // A deletion. Same shape as post.updated; circleId and the group ids are
  // captured BEFORE the rows are deleted (they can't be looked up after).
  'post.deleted': {
    posts: Array<{ postId: string; groupId: string }>
    type: string
    circleId: string | null
    actorId: string
  }
  // An RSVP set or switched on an EVENT post, or cleared (response null).
  'event.rsvp': {
    postId: string
    groupId: string
    circleId: string | null
    userId: string
    response: string | null
  }
  // A user became a member of a family (invite accepted/registered, admin
  // add, register with groupIds). Not emitted when already a member.
  'member.joined': {
    groupId: string
    userId: string
  }
  'comment.created': {
    commentId: string
    postId: string
    postAuthorId: string
    groupId: string
    groupName: string
    authorId: string
    authorName: string
    content: string
    hasAttachment: boolean
    parentId: string | null
    // As sent by the client (resolved from "@name" typing) — NOT yet
    // validated. Subscribers must re-check each id is a current member of
    // the post's group before acting on it.
    mentionedUserIds: string[]
    // The comment row's own metadata (Comment.metadata) — null for every
    // ordinary user-authored comment, {kind: 'trip_checkin', ...} for a TRIP
    // check-in (services/postTypes/trip.ts). Lets the notifications
    // subscriber recognize a check-in and notify with `trip_checkin` instead
    // of the normal `new_comment`, without re-querying the comment.
    metadata: unknown
    // Set only by trip.ts's `checkin` interaction: one entry per Comment
    // copy the check-in created — one for a single-group trip, one per
    // cross-post sibling otherwise (mirrors post.created's `posts` array).
    // Lets the notifications subscriber notify a recipient who's in several
    // sibling groups exactly once. Absent for ordinary comments
    // (routes/comments.ts never sets it).
    checkinTargets?: Array<{ commentId: string; postId: string; groupId: string; groupName: string }>
  }
  'reaction.added': {
    // Set (not removed) reactions only — covers both adding and switching.
    targetKind: 'post' | 'comment'
    postId: string
    commentId: string | null
    groupId: string
    groupName: string
    targetAuthorId: string
    targetContent: string | null
    reactorId: string
    reactorName: string
    reactionType: string
  }
  'chat.created': {
    conversationId: string
    conversationKind: string
    messageId: string
    groupId: string | null
    groupName: string | null
    participantIds: string[]
    authorId: string
    authorName: string
    content: string | null
    hasAttachment: boolean
    kind: string
    refPostId: string | null
  }
  'story.created': {
    // One entry per Story row — one per target group for a cross-posted
    // story, mirroring post.created's `posts`.
    stories: Array<{ storyId: string; groupId: string; groupName: string }>
    authorId: string
    authorName: string
    circleId: string | null
    createdAt: Date
  }
  'story.reaction.added': {
    // Set (not removed) reactions only — covers both adding and switching.
    storyId: string
    groupName: string
    storyAuthorId: string
    reactorId: string
    reactorName: string
    reactionType: string
  }
  'story.reply.created': {
    storyId: string
    groupName: string
    storyAuthorId: string
    fromUserId: string
    fromUserName: string
    content: string
  }
  // Gift lists (issue #307, routes/giftLists.ts). Payloads carry ids only:
  // the subscriber re-reads the list's title and current participants, so a
  // stale payload can never notify someone who has since left.
  'giftList.participantsAdded': {
    postId: string
    actorId: string
    actorName: string
    userIds: string[]
  }
  // A Secret Santa draw was made or redone. Deliberately carries no pairing
  // — notifications must never name anyone's recipient.
  'giftList.drawn': {
    postId: string
    actorId: string
  }
  'giftList.itemAdded': {
    postId: string
    ownerId: string
    ownerName: string
  }
}

type Handler<K extends keyof DomainEvents> = (payload: DomainEvents[K]) => void | Promise<void>

const handlers = new Map<keyof DomainEvents, Handler<keyof DomainEvents>[]>()

export function onDomainEvent<K extends keyof DomainEvents>(event: K, handler: Handler<K>): void {
  const list = handlers.get(event) ?? []
  list.push(handler as Handler<keyof DomainEvents>)
  handlers.set(event, list)
}

export function emitDomainEvent<K extends keyof DomainEvents>(event: K, payload: DomainEvents[K]): void {
  for (const handler of handlers.get(event) ?? []) {
    Promise.resolve()
      .then(() => handler(payload))
      .catch((err) => console.error(`Domain event handler failed for ${event}`, err))
  }
}

// Test-only escape hatch: buildApp() registers subscribers idempotently, so a
// test that wants to assert against a clean listener set can reset here.
export function __clearDomainEventHandlersForTests(): void {
  handlers.clear()
}
