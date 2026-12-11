import { onDomainEvent } from '../events.js'
import { prisma } from '../db.js'
import {
  notifyGroup,
  notifyUser,
  notifyUsers,
  excerptText,
  reactionEmoji,
  SYSTEM_SENDER_ID,
} from '../services/notifications.js'
import { getAllSettings } from '../services/settings.js'
import i18n from '../i18n/index.js'
import { isTripCheckinMetadata } from '../services/postTypes/trip.js'
import { isAlbumPhotoMetadata } from '../services/postTypes/album.js'
import { GIFT_LIST_POST_TYPE, getParticipantIds, isGiftListTypeData } from '../services/giftLists.js'

// Translates domain facts into notification decisions — which event type
// notifies whom. Routes only emit what happened (see src/events.ts); every
// "who should be told" rule lives here, so adding another consumer of the
// same events (activity log, webhook, ...) never touches a route.

let registered = false

export function registerNotificationSubscriber(): void {
  // buildApp() runs once per process in production but many times across a
  // test file — the event handler registry is module-global, so guard against
  // registering (and therefore notifying) twice.
  if (registered) return
  registered = true

  onDomainEvent('post.created', async (event) => {
    // A gift list notifies its participants they were added — never the
    // generic new_post (the hidden circle would narrow that to participants
    // anyway, but "X added you to Y" is the useful message).
    if (event.type === GIFT_LIST_POST_TYPE) {
      await notifyGiftListInvite(event.posts[0].postId, event.authorId, event.authorName)
      return
    }

    // Cross-posting fans one write out into several sibling Posts (one per
    // target group) — a member of more than one target group must still get
    // exactly one notification, not one per group they're in. Every member
    // of every target group is a candidate; each is assigned to the FIRST
    // event-post (in emission order) whose group they belong to, then
    // notified once via that post's id/group name.
    const groupIds = event.posts.map((p) => p.groupId)
    const memberships = await prisma.groupMember.findMany({
      where: { groupId: { in: groupIds }, userId: { not: event.authorId } },
      select: { groupId: true, userId: true },
    })
    const groupIdsByUserId = new Map<string, Set<string>>()
    for (const m of memberships) {
      const set = groupIdsByUserId.get(m.userId) ?? new Set<string>()
      set.add(m.groupId)
      groupIdsByUserId.set(m.userId, set)
    }

    const assigned = new Set<string>()
    for (const post of event.posts) {
      const recipientIds = [...groupIdsByUserId.entries()]
        .filter(([userId, groups]) => !assigned.has(userId) && groups.has(post.groupId))
        .map(([userId]) => userId)
      if (recipientIds.length === 0) continue
      recipientIds.forEach((id) => assigned.add(id))

      await notifyUsers({
        type: 'new_post',
        userIds: recipientIds,
        senderId: event.authorId,
        postId: post.postId,
        params: { author: event.authorName, group: post.groupName, excerpt: excerptText(event.content) },
      })
    }

    // A milestone post in a chitchat-enabled group also drops a system
    // message into that group's chat (deep-linking back to the post via
    // refPostId) — inserted directly, no chat.created event, so it doesn't
    // trigger a second (redundant) notification on top of the new_post one
    // above.
    // A circle-private milestone deliberately posts NO system chat message:
    // the one central group chat is group-wide (there is no per-circle chat
    // in this version), so the message would announce the post's existence —
    // author, milestone label and a deep link — to every group member,
    // including the ones the circle exists to exclude.
    if (event.type === 'MILESTONE' && !event.circleId) {
      const chitchatGroups = await prisma.group.findMany({
        where: { id: { in: groupIds }, chitchatEnabled: true },
        select: { id: true },
      })
      if (chitchatGroups.length > 0) {
        const chitchatGroupIds = new Set(chitchatGroups.map((g) => g.id))
        const settings = await getAllSettings()
        const t = i18n.getFixedT(settings.defaultLanguage)
        const label = event.milestoneTag || excerptText(event.content)
        const content = label
          ? t('chat.systemMilestoneMessage', { author: event.authorName, milestoneTag: label })
          : t('chat.systemMilestoneMessageGeneric', { author: event.authorName })

        const messages = await Promise.all(
          event.posts
            .filter((post) => chitchatGroupIds.has(post.groupId))
            .map(async (post) => {
              const conversation = await prisma.chatConversation.upsert({
                where: { groupId: post.groupId },
                update: { updatedAt: new Date() },
                create: { kind: 'FAMILY', groupId: post.groupId },
              })
              return {
                conversationId: conversation.id,
                groupId: post.groupId,
                authorId: event.authorId,
                kind: 'SYSTEM_MILESTONE',
                content,
                refPostId: post.postId,
              }
            })
        )
        await prisma.chatMessage.createMany({ data: messages })
      }
    }
  })

  onDomainEvent('comment.created', async (event) => {
    // A TRIP check-in (services/postTypes/trip.ts's `checkin` interaction)
    // is stored as a Comment for reuse of the comment infrastructure, but it
    // isn't a conversational reply — it concerns the WHOLE group (like
    // new_post/new_chat_message), not just thread participants, and it must
    // never also fire the generic new_comment notification below. Push-only
    // (no email), same precedent as new_chat_message.
    if (isTripCheckinMetadata(event.metadata)) {
      const place = event.metadata.place
      const startOfTodayUtc = new Date()
      startOfTodayUtc.setUTCHours(0, 0, 0, 0)

      // A cross-posted trip's check-in carries one target per sibling
      // Comment copy — a member of several sibling groups must be notified
      // exactly once, so each candidate is assigned to the FIRST target (in
      // emission order) whose group they belong to. Mirrors the post.created
      // handler above.
      const targets = event.checkinTargets ?? [
        { commentId: event.commentId, postId: event.postId, groupId: event.groupId, groupName: event.groupName },
      ]
      const memberships = await prisma.groupMember.findMany({
        where: { groupId: { in: targets.map((t) => t.groupId) }, userId: { not: event.authorId } },
        select: { groupId: true, userId: true },
      })
      const groupIdsByUserId = new Map<string, Set<string>>()
      for (const m of memberships) {
        const set = groupIdsByUserId.get(m.userId) ?? new Set<string>()
        set.add(m.groupId)
        groupIdsByUserId.set(m.userId, set)
      }

      const assigned = new Set<string>()
      for (const target of targets) {
        const recipientIds = [...groupIdsByUserId.entries()]
          .filter(([userId, groups]) => !assigned.has(userId) && groups.has(target.groupId))
          .map(([userId]) => userId)
        if (recipientIds.length === 0) continue
        recipientIds.forEach((id) => assigned.add(id))

        // Per check-in AUTHOR and per TARGET post (not per trip) — a
        // co-traveler's bundling count is independent of the trip author's,
        // and counting on this target's own postId (rather than the
        // invoked event.postId) keeps the count accurate even if per-group
        // admin moderation has removed a copy from one sibling but not
        // another.
        const countForTarget = await prisma.comment.count({
          where: {
            postId: target.postId,
            authorId: event.authorId,
            metadata: { path: ['kind'], equals: 'trip_checkin' },
            createdAt: { gte: startOfTodayUtc },
          },
        })

        await notifyUsers({
          type: 'trip_checkin',
          userIds: recipientIds,
          senderId: event.authorId,
          postId: target.postId,
          // count drives i18next pluralization (tripCheckin_one/_other, see
          // the locale files) — 1 = this author's first check-in today for
          // this trip, 2+ = "checked in N times today, last stop: {place}".
          params: { author: event.authorName, group: target.groupName, place, count: countForTarget },
          // Same-day check-ins from the same author are bundled into ONE
          // notification per recipient rather than one push/row per stop:
          // notify()'s bundling (see services/notifications.ts) UPDATEs an
          // existing same-day trip_checkin row in place (new message, marked
          // unread, createdAt refreshed so it resurfaces) instead of
          // creating a new row/push when one already exists for this
          // (recipient, postId, type) since startOfTodayUtc.
          bundleSince: startOfTodayUtc,
        })
      }
      return
    }

    // An ALBUM photo contribution (services/postTypes/album.ts's `addPhotos`
    // interaction) is stored as a Comment for the same reuse reasons as a TRIP
    // check-in, and notifies the WHOLE group (anyone might want to see new
    // photos), not just thread participants — never the generic new_comment
    // below. Push-only, same precedent as trip_checkin/new_chat_message. This
    // block mirrors the trip_checkin one above (cross-post target dedup +
    // same-day bundling) minus the per-check-in `place`.
    if (isAlbumPhotoMetadata(event.metadata)) {
      const startOfTodayUtc = new Date()
      startOfTodayUtc.setUTCHours(0, 0, 0, 0)

      const targets = event.checkinTargets ?? [
        { commentId: event.commentId, postId: event.postId, groupId: event.groupId, groupName: event.groupName },
      ]
      const memberships = await prisma.groupMember.findMany({
        where: { groupId: { in: targets.map((t) => t.groupId) }, userId: { not: event.authorId } },
        select: { groupId: true, userId: true },
      })
      const groupIdsByUserId = new Map<string, Set<string>>()
      for (const m of memberships) {
        const set = groupIdsByUserId.get(m.userId) ?? new Set<string>()
        set.add(m.groupId)
        groupIdsByUserId.set(m.userId, set)
      }

      const assigned = new Set<string>()
      for (const target of targets) {
        const recipientIds = [...groupIdsByUserId.entries()]
          .filter(([userId, groups]) => !assigned.has(userId) && groups.has(target.groupId))
          .map(([userId]) => userId)
        if (recipientIds.length === 0) continue
        recipientIds.forEach((id) => assigned.add(id))

        // Per contribution AUTHOR and per TARGET post (mirrors trip_checkin) —
        // counts this author's contributions to this album copy today, so the
        // notification bundles into "added photos N times" rather than one
        // push per contribution.
        const countForTarget = await prisma.comment.count({
          where: {
            postId: target.postId,
            authorId: event.authorId,
            metadata: { path: ['kind'], equals: 'album_photo' },
            createdAt: { gte: startOfTodayUtc },
          },
        })

        await notifyUsers({
          type: 'album_photo',
          userIds: recipientIds,
          senderId: event.authorId,
          postId: target.postId,
          // count drives i18next pluralization (albumPhoto_one/_other).
          params: { author: event.authorName, group: target.groupName, count: countForTarget },
          bundleSince: startOfTodayUtc,
        })
      }
      return
    }

    // Only the post's author and people already participating in this
    // thread are relevant to a new comment — not the whole group.
    const priorParticipants = await prisma.comment.findMany({
      where: { postId: event.postId, id: { not: event.commentId } },
      select: { authorId: true },
      distinct: ['authorId'],
    })
    const candidateIds = [...new Set([event.postAuthorId, ...priorParticipants.map((c) => c.authorId)])]
    // Narrow to people who are still members of the group — a removed member
    // (even the original author) shouldn't keep getting its activity.
    const members = await prisma.groupMember.findMany({
      where: { groupId: event.groupId, userId: { in: candidateIds } },
      select: { userId: true },
    })
    const recipientIds = members.map((m) => m.userId)

    // The client resolves "@name" against the group member list and sends
    // back user ids — re-validate each one is a *current* member of this
    // post's group rather than trusting the client outright (same pattern as
    // the thread-participant lookup above).
    let mentionedIds: string[] = []
    if (event.mentionedUserIds.length > 0) {
      const mentionMembers = await prisma.groupMember.findMany({
        where: { groupId: event.groupId, userId: { in: event.mentionedUserIds } },
        select: { userId: true },
      })
      mentionedIds = mentionMembers.map((m) => m.userId).filter((id) => id !== event.authorId)
    }
    // A mentioned thread participant gets the "mention" notification instead
    // of the generic "new_comment" one, so they aren't notified twice.
    const threadRecipientIds = recipientIds.filter((id) => !mentionedIds.includes(id))

    const params = {
      author: event.authorName,
      group: event.groupName,
      excerpt: excerptText(event.content, event.hasAttachment ? '📷' : ''),
    }

    await notifyUsers({
      type: 'new_comment',
      userIds: threadRecipientIds,
      senderId: event.authorId,
      postId: event.postId,
      params,
    })

    if (mentionedIds.length > 0) {
      await notifyUsers({
        type: 'mention',
        userIds: mentionedIds,
        senderId: event.authorId,
        postId: event.postId,
        params,
      })
    }
  })

  onDomainEvent('reaction.added', async (event) => {
    // Reacting to your own post/comment is a valid fact but not worth a
    // notification (notify() would drop the sender anyway — skip the work).
    if (event.targetAuthorId === event.reactorId) return

    await notifyUser({
      type: event.targetKind === 'post' ? 'new_like_post' : 'new_like_comment',
      userId: event.targetAuthorId,
      senderId: event.reactorId,
      postId: event.postId,
      params: {
        author: event.reactorName,
        group: event.groupName,
        excerpt: excerptText(event.targetContent),
        emoji: reactionEmoji(event.reactionType),
      },
    })
  })

  onDomainEvent('story.created', async (event) => {
    // Stories are opt-in noise: only members who turned pushOnStory on hear
    // about them at all (not even an in-app row for everyone else), and at
    // most once per author per group per UTC day — a family member posting
    // twenty stories from a birthday party is one notification, not twenty.
    const startOfTodayUtc = new Date(event.createdAt)
    startOfTodayUtc.setUTCHours(0, 0, 0, 0)
    const eventStoryIds = event.stories.map((s) => s.storyId)

    const earlierToday = await prisma.story.findMany({
      where: {
        authorId: event.authorId,
        groupId: { in: event.stories.map((s) => s.groupId) },
        createdAt: { gte: startOfTodayUtc },
        id: { notIn: eventStoryIds },
      },
      select: { groupId: true },
    })
    const alreadyAnnounced = new Set(earlierToday.map((s) => s.groupId))
    const targets = event.stories.filter((s) => !alreadyAnnounced.has(s.groupId))
    if (targets.length === 0) return

    const memberships = await prisma.groupMember.findMany({
      where: {
        groupId: { in: targets.map((t) => t.groupId) },
        userId: { not: event.authorId },
        user: { pushOnStory: true },
      },
      select: { groupId: true, userId: true },
    })

    // Cross-post dedupe, same as post.created: a member of several target
    // groups is told once, via the first target they belong to. Circle
    // narrowing happens inside notify() off the storyId.
    const assigned = new Set<string>()
    for (const target of targets) {
      const recipientIds = memberships
        .filter((m) => m.groupId === target.groupId && !assigned.has(m.userId))
        .map((m) => m.userId)
      if (recipientIds.length === 0) continue
      recipientIds.forEach((id) => assigned.add(id))

      await notifyUsers({
        type: 'new_story',
        userIds: recipientIds,
        senderId: event.authorId,
        storyId: target.storyId,
        params: { author: event.authorName, group: target.groupName },
      })
    }
  })

  onDomainEvent('story.reaction.added', async (event) => {
    if (event.storyAuthorId === event.reactorId) return
    await notifyUser({
      type: 'story_reaction',
      userId: event.storyAuthorId,
      senderId: event.reactorId,
      storyId: event.storyId,
      params: { author: event.reactorName, group: event.groupName, emoji: reactionEmoji(event.reactionType) },
    })
  })

  onDomainEvent('story.reply.created', async (event) => {
    // Goes only to the story's author — the reply is private between the
    // two of them, so it's never fanned out anywhere else.
    await notifyUser({
      type: 'story_reply',
      userId: event.storyAuthorId,
      senderId: event.fromUserId,
      storyId: event.storyId,
      params: { author: event.fromUserName, group: event.groupName, excerpt: excerptText(event.content) },
    })
  })

  onDomainEvent('giftList.participantsAdded', async (event) => {
    await notifyGiftListInvite(event.postId, event.actorId, event.actorName, event.userIds)
  })

  onDomainEvent('giftList.drawn', async (event) => {
    const list = await loadGiftList(event.postId)
    if (!list) return
    // No recipient name anywhere in this text: it renders on lock screens.
    // Sent by the system, so the person whose action triggered a (re)draw —
    // a participating admin, the starter — learns their new name too.
    await notifyUsers({
      type: 'gift_draw',
      userIds: list.participantIds,
      senderId: SYSTEM_SENDER_ID,
      postId: event.postId,
      params: { title: list.title },
    })
  })

  onDomainEvent('giftList.itemAdded', async (event) => {
    // Only the GIVER of the wisher hears about it, and only while a draw is
    // active — without a draw nobody is "responsible" for this person, so
    // it stays silent (no spam to the whole list).
    const list = await loadGiftList(event.postId)
    if (!list?.drawn) return
    const assignment = await prisma.giftDrawAssignment.findUnique({
      where: { postId_recipientId: { postId: event.postId, recipientId: event.ownerId } },
      select: { giverId: true },
    })
    if (!assignment) return

    const startOfTodayUtc = new Date()
    startOfTodayUtc.setUTCHours(0, 0, 0, 0)
    // Wishes added before today's draw aren't news to this giver.
    const since = new Date(Math.max(startOfTodayUtc.getTime(), list.drawnAt!.getTime()))
    const count = await prisma.giftListItem.count({
      where: { postId: event.postId, ownerId: event.ownerId, createdAt: { gte: since } },
    })
    await notifyUsers({
      type: 'gift_list_updated',
      userIds: [assignment.giverId],
      senderId: event.ownerId,
      postId: event.postId,
      params: { author: event.ownerName, title: list.title, count },
      bundleSince: startOfTodayUtc,
    })
  })

  onDomainEvent('chat.created', async (event) => {
    // The one central group chat notifies every OTHER member of the group
    // (notifyGroup already excludes the sender) — mirrors new_post's
    // whole-group scope, not comment.created's thread-participants-only one.
    // SYSTEM_MILESTONE messages are inserted directly by the post.created
    // handler above and never emit chat.created, so this only ever sees USER
    // messages — but the guard stays here too as a second line of defense
    // against ever double-notifying a milestone post.
    if (event.kind !== 'USER') return

    if (event.conversationKind === 'PRIVATE') {
      await notifyUsers({
        type: 'new_direct_message',
        userIds: event.participantIds,
        senderId: event.authorId,
        chatConversationId: event.conversationId,
        params: { author: event.authorName },
      })
      return
    }
    if (!event.groupId || !event.groupName) return

    await notifyGroup({
      type: 'new_chat_message',
      groupId: event.groupId,
      senderId: event.authorId,
      // Lets tapping the push open this family's chat.
      chatGroupId: event.groupId,
      params: {
        author: event.authorName,
        group: event.groupName,
        excerpt: excerptText(event.content, event.hasAttachment ? '📷' : ''),
      },
    })
  })
}

async function loadGiftList(postId: string) {
  const post = await prisma.post.findUnique({
    where: { id: postId },
    select: { typeData: true, circleId: true, groupId: true },
  })
  if (!post?.circleId || !isGiftListTypeData(post.typeData)) return null
  return {
    title: post.typeData.title,
    drawn: !!post.typeData.drawnAt,
    drawnAt: post.typeData.drawnAt ? new Date(post.typeData.drawnAt) : null,
    participantIds: await getParticipantIds({ circleId: post.circleId, groupId: post.groupId }),
  }
}

async function notifyGiftListInvite(
  postId: string,
  actorId: string,
  actorName: string,
  // Omitted at creation: everyone on the list (bar the starter) is new.
  userIds?: string[]
): Promise<void> {
  const list = await loadGiftList(postId)
  if (!list) return
  await notifyUsers({
    type: 'gift_list_invite',
    // Narrowed to the CURRENT participants, which (unlike notify()'s circle
    // filter) also requires them to still be in the family.
    userIds: userIds ? userIds.filter((id) => list.participantIds.includes(id)) : list.participantIds,
    senderId: actorId,
    postId,
    params: { author: actorName, title: list.title },
  })
}
