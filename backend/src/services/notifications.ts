import { prisma } from '../db.js'
import { publishRealtime } from './realtime.js'
import { getAllSettings } from './settings.js'
import i18n from '../i18n/index.js'
import { notificationChannels } from './notificationChannels/index.js'
import { pushChannel, sendPush } from './notificationChannels/push.js'
import type { NotifyType, Recipient } from './notificationChannels/types.js'
import { filterRecipientsByCircle } from './circles.js'
import { findAccessibleConversation } from './chatConversations.js'

export type { NotifyType, Recipient } from './notificationChannels/types.js'
// Re-exported for callers that only need the SMTP transport (not a full
// notification), so they don't have to know channels moved.
export { createTransporter } from './notificationChannels/email.js'

// No real user has this id, so notifyGroup's sender-exclusion filter never
// excludes anyone — used by system-generated notifications (on-this-day,
// new-media-assets) that aren't "from" any group member.
export const SYSTEM_SENDER_ID = '__system__'

const EXCERPT_MAX_LENGTH = 80

// Trims a post/comment body down to a short quote for notification text.
// Collapses newlines so a multi-line post doesn't blow up a one-line
// notification. `fallback` fills the quote for an attachment-only comment
// with no text of its own (a plain emoji, like reactionEmoji below, needs no
// translation) rather than leaving the notification with an empty `""`.
export function excerptText(content?: string | null, fallback = ''): string {
  if (!content) return fallback
  const collapsed = content.replace(/\s+/g, ' ').trim()
  if (!collapsed) return fallback
  return collapsed.length > EXCERPT_MAX_LENGTH ? `${collapsed.slice(0, EXCERPT_MAX_LENGTH).trimEnd()}…` : collapsed
}

// Mirrors mobile's constants/reactions.ts REACTION_EMOJI — kept as a small
// local copy rather than a shared package since this is the only backend use.
const REACTION_EMOJI: Record<string, string> = {
  LIKE: '👍',
  LOVE: '❤️',
  HAHA: '😂',
  WOW: '😮',
  SAD: '😢',
  CARE: '🥰',
}

export function reactionEmoji(type: string): string {
  return REACTION_EMOJI[type] ?? REACTION_EMOJI.LIKE
}

// Maps each event to the i18next key (under `notifications.`) used to render
// its message, in the recipient's own language (User.language) or the
// server's configured defaultLanguage when they never chose one.
const MESSAGE_KEY: Record<NotifyType, string> = {
  new_post: 'notifications.newPost',
  new_comment: 'notifications.newComment',
  new_like_post: 'notifications.newLikePost',
  new_like_comment: 'notifications.newLikeComment',
  mention: 'notifications.mention',
  on_this_day: 'notifications.onThisDay',
  new_media_assets: 'notifications.newMediaAssets',
  new_chat_message: 'notifications.newChatMessage',
  new_direct_message: 'notifications.newDirectMessage',
  // count-pluralized (_one/_other) — see notifications.tripCheckin_one/_other
  // in the locale files and src/subscribers/notifications.ts, which computes
  // `count` (today's check-in count for this author on this trip).
  trip_checkin: 'notifications.tripCheckin',
  // count-pluralized like trip_checkin — bundles same-day contributions from
  // the same author into one notification (see src/subscribers/notifications.ts).
  album_photo: 'notifications.albumPhoto',
  new_story: 'notifications.newStory',
  story_reply: 'notifications.storyReply',
  story_reaction: 'notifications.storyReaction',
  gift_list_invite: 'notifications.giftListInvite',
  gift_draw: 'notifications.giftDraw',
  // count-pluralized like trip_checkin (same-day bundling).
  gift_list_updated: 'notifications.giftListUpdated',
}

// Posts (and the posts on-this-day resurfaces) can be photo/video-only with
// no text — these types fall back to a "media" variant of their template
// when `params.excerpt` is empty, since new_comment/mention/new_like_comment
// always have text (a comment can't be empty) and don't need one.
const MEDIA_MESSAGE_KEY: Partial<Record<NotifyType, string>> = {
  new_post: 'notifications.newPostMedia',
  new_like_post: 'notifications.newLikePostMedia',
  on_this_day: 'notifications.onThisDayMedia',
}

function resolveMessageKey(type: NotifyType, params: Record<string, string | number>): string {
  const hasExcerpt = typeof params.excerpt === 'string' && params.excerpt.trim().length > 0
  if (!hasExcerpt && MEDIA_MESSAGE_KEY[type]) return MEDIA_MESSAGE_KEY[type]!
  return MESSAGE_KEY[type]
}

interface NotifyOptions {
  type: NotifyType
  senderId: string
  // Omitted (or null) for event types with no associated post — currently
  // only new_media_assets, which is scoped to an album/group instead of a
  // single post.
  postId?: string | null
  // Set instead of postId for story notifications (new_story, story_reply,
  // story_reaction). Circle-filtered exactly like postId below.
  storyId?: string | null
  chatConversationId?: string | null
  // Push routing only (family chat), see ChannelSendArgs.chatGroupId.
  chatGroupId?: string | null
  // Extra keys beyond author/group (e.g. `count` for on-this-day's
  // "N years ago" pluralization) are simply ignored by templates that don't
  // reference them, so this stays permissive rather than per-type.
  params: Record<string, string | number>
  recipientIds: string[]
  // Opt-in bundling: when set, a recipient who already has a `type` +
  // `postId` Notification row created at/after this timestamp gets that row
  // UPDATED in place (new message, marked unread again, createdAt refreshed
  // so it resurfaces) instead of a brand-new row — and gets no second
  // channel delivery (push/email) for it either. Only a recipient with no
  // such existing row gets the normal create-row-and-deliver path. Today
  // this only backs trip check-in bundling (see subscribers/notifications.ts)
  // but is generic enough for a future same-day-digest need.
  bundleSince?: Date
}

// Recipients grouped by the language their notification is written in.
export function groupByLanguage<T extends { language?: string | null }>(
  recipients: T[],
  defaultLanguage: string
): Map<string, T[]> {
  const groups = new Map<string, T[]>()
  for (const recipient of recipients) {
    const language = recipient.language || defaultLanguage
    groups.set(language, [...(groups.get(language) ?? []), recipient])
  }
  return groups
}

async function notify(options: NotifyOptions) {
  const { type, senderId, params, recipientIds, bundleSince } = options
  const postId = options.postId ?? null
  const storyId = options.storyId ?? null
  const chatConversationId = options.chatConversationId ?? null
  const chatGroupId = options.chatGroupId ?? null

  let ids = [...new Set(recipientIds)].filter((id) => id !== senderId)
  if (ids.length === 0) return

  // Circle privacy is enforced HERE, once, rather than at each of the half
  // dozen places that assemble a recipient list (group fan-out, thread
  // participants, mentions, trip check-in targets, on-this-day). Every
  // notification that concerns a post carries its postId, so this single
  // filter covers every existing type and any type added later — a new
  // notification path cannot forget it and quietly tell a group member about
  // a post they can't open.
  //
  // A notification with no postId (nothing to leak) skips the query entirely,
  // as does a post that isn't circle-scoped.
  if (postId) {
    const post = await prisma.post.findUnique({ where: { id: postId }, select: { circleId: true } })
    ids = await filterRecipientsByCircle(post?.circleId ?? null, ids)
    if (ids.length === 0) return
  }
  // Same rule for a circle-scoped story.
  if (storyId) {
    const story = await prisma.story.findUnique({ where: { id: storyId }, select: { circleId: true } })
    ids = await filterRecipientsByCircle(story?.circleId ?? null, ids)
    if (ids.length === 0) return
  }
  if (chatConversationId) {
    const eligible = await Promise.all(
      ids.map(async (id) => ((await findAccessibleConversation(chatConversationId, id)) ? id : null))
    )
    ids = eligible.filter((id): id is string => !!id)
    if (ids.length === 0) return
  }

  const allRecipients: Recipient[] = await prisma.user.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      email: true,
      emailOnNewPost: true,
      emailOnNewComment: true,
      emailOnNewLike: true,
      pushOnNewPost: true,
      pushOnNewComment: true,
      pushOnNewLike: true,
      pushOnChitchat: true,
      pushOnStory: true,
      pushOnGiftList: true,
      ntfyTopic: true,
      language: true,
    },
  })
  if (allRecipients.length === 0) return

  const settings = await getAllSettings()
  // Every recipient reads the notification in their own language
  // (User.language, the server's defaultLanguage when they never chose one),
  // so the fan-out below runs once per language in use.
  for (const [language, recipients] of groupByLanguage(allRecipients, settings.defaultLanguage)) {
    await deliver(recipients, language)
  }

  async function deliver(recipients: Recipient[], language: string) {
    const message = i18n.getFixedT(language)(resolveMessageKey(type, params), params)

    // Recipients who already have a bundle-eligible row get it updated
    // instead of a new one created (and no channel delivery below) — everyone
    // else falls through to the normal create + deliver path.
    let updateRecipientIds = new Set<string>()
    if (bundleSince && postId) {
      const existing = await prisma.notification.findMany({
        where: {
          userId: { in: recipients.map((r) => r.id) },
          type,
          relatedPostId: postId,
          createdAt: { gte: bundleSince },
        },
        select: { id: true, userId: true },
      })
      if (existing.length > 0) {
        updateRecipientIds = new Set(existing.map((row) => row.userId))
        await prisma.notification.updateMany({
          where: { id: { in: existing.map((row) => row.id) } },
          data: { message, readAt: null, createdAt: new Date() },
        })
      }
    }

    const createRecipients = recipients.filter((r) => !updateRecipientIds.has(r.id))

    // The in-app history row is written unconditionally (for non-bundled
    // recipients) — channels below are the optional deliveries of it.
    if (createRecipients.length > 0) {
      try {
        await prisma.notification.createMany({
          data: createRecipients.map((r) => ({
            userId: r.id,
            type,
            relatedPostId: postId,
            relatedStoryId: storyId,
            relatedChatConversationId: chatConversationId,
            message,
          })),
        })
      } catch (error) {
        // A private conversation can disappear between the access re-check and
        // this insert (for example while either participant deletes an
        // account). Treat that race as "no notification left to deliver";
        // every other integrity error must still surface.
        if (
          chatConversationId &&
          typeof error === 'object' &&
          error !== null &&
          (error as { code?: string }).code === 'P2003'
        ) {
          return
        }
        throw error
      }
    }

    // Tell open apps right away (GET /api/events): everyone whose
    // notification list just changed, bundled updates included.
    void publishRealtime(
      recipients.map((r) => r.id),
      { type, postId, storyId, chatConversationId, chatGroupId }
    )

    // Channels run in parallel and each failure is trapped, so one broken
    // delivery mechanism never blocks the others. Bundled (updated-in-place)
    // recipients deliberately get no second delivery — that's the whole point
    // of bundling same-day check-ins into one notification instead of
    // spamming one push per stop.
    await Promise.all(
      notificationChannels.map(async (channel) => {
        if (!channel.isEnabled(settings)) return
        const wanted = createRecipients.filter((r) => channel.wants(r, type))
        if (wanted.length === 0) return
        try {
          await channel.send({
            type,
            recipients: wanted,
            message,
            language,
            settings,
            postId,
            storyId,
            chatConversationId,
            chatGroupId,
          })
        } catch (err) {
          console.error(`Notification channel "${channel.id}" failed`, err)
        }
      })
    )
  }
}

// Notifies every other member of a group — used for events that concern the
// whole group (new post, new comment).
export async function notifyGroup(options: {
  type: NotifyType
  groupId: string
  senderId: string
  postId?: string | null
  chatGroupId?: string | null
  // Extra keys beyond author/group (e.g. `count` for on-this-day's
  // "N years ago" pluralization) are simply ignored by templates that don't
  // reference them, so this stays permissive rather than per-type.
  params: Record<string, string | number>
}) {
  const { groupId, ...rest } = options
  const members = await prisma.groupMember.findMany({
    where: { groupId, userId: { not: options.senderId } },
  })

  await notify({ ...rest, recipientIds: members.map((m) => m.userId) })
}

// Notifies a single user — used for events that only concern one person
// (e.g. someone liking their post).
export async function notifyUser(options: {
  type: NotifyType
  userId: string
  senderId: string
  postId?: string | null
  storyId?: string | null
  chatConversationId?: string | null
  // Extra keys beyond author/group (e.g. `count` for on-this-day's
  // "N years ago" pluralization) are simply ignored by templates that don't
  // reference them, so this stays permissive rather than per-type.
  params: Record<string, string | number>
}) {
  const { userId, ...rest } = options
  await notify({ ...rest, recipientIds: [userId] })
}

// Notifies an explicit set of users — used for events that concern people
// engaged with a specific thread (the post's author and anyone who has
// already commented on it), rather than the whole group.
export async function notifyUsers(options: {
  type: NotifyType
  userIds: string[]
  senderId: string
  postId?: string | null
  storyId?: string | null
  chatConversationId?: string | null
  // Extra keys beyond author/group (e.g. `count` for on-this-day's
  // "N years ago" pluralization) are simply ignored by templates that don't
  // reference them, so this stays permissive rather than per-type.
  params: Record<string, string | number>
  // See NotifyOptions.bundleSince above.
  bundleSince?: Date
}) {
  const { userIds, ...rest } = options
  await notify({ ...rest, recipientIds: userIds })
}

// Thrown for expected, user-facing push-send failures so routes can map them
// to a translated message instead of leaking internals (same pattern as
// PostTypeError in services/postTypes/types.ts). `code` is an i18n error key
// suffix and always maps to HTTP 400.
export class PushNotificationError extends Error {
  constructor(
    public code: string,
    message?: string
  ) {
    super(message ?? code)
    this.name = 'PushNotificationError'
  }
}

export interface PostPushResendResult {
  recipientCount: number
  tokenCount: number
  successCount: number
  failureCount: number
}

// Admin-only manual resend of a post's "new post" push notification — e.g. a
// member missed it because their device was offline when it first fired.
// Deliberately push-only: it doesn't touch email and doesn't re-create the
// in-app Notification row (already written by the original post.created
// event), only re-delivers the OS-level push. Returns null if the post
// doesn't exist, so the caller can 404.
export async function resendPostPush(postId: string, triggeredByAdminId: string): Promise<PostPushResendResult | null> {
  const post = await prisma.post.findUnique({
    where: { id: postId },
    select: {
      id: true,
      content: true,
      authorId: true,
      groupId: true,
      circleId: true,
      author: { select: { name: true } },
      group: { select: { name: true } },
    },
  })
  if (!post) return null

  const settings = await getAllSettings()
  if (!settings.pushNotificationsEnabled) {
    throw new PushNotificationError('pushNotificationsDisabled')
  }

  const members = await prisma.groupMember.findMany({
    where: { groupId: post.groupId, userId: { not: post.authorId } },
    select: { userId: true },
  })

  // This resend does NOT go through notify(), so it has to apply the circle
  // narrowing itself — a push renders its excerpt on the lock screen, so
  // pushing a circle-private post to the whole group would leak the content,
  // not merely its existence. Same helper notify() uses, so the two can't
  // drift apart.
  const recipientIds = await filterRecipientsByCircle(
    post.circleId,
    members.map((m) => m.userId)
  )
  if (recipientIds.length === 0) {
    return { recipientCount: 0, tokenCount: 0, successCount: 0, failureCount: 0 }
  }

  const recipients: Recipient[] = await prisma.user.findMany({
    where: { id: { in: recipientIds } },
    select: {
      id: true,
      email: true,
      emailOnNewPost: true,
      emailOnNewComment: true,
      emailOnNewLike: true,
      pushOnNewPost: true,
      pushOnNewComment: true,
      pushOnNewLike: true,
      pushOnChitchat: true,
      pushOnStory: true,
      pushOnGiftList: true,
      ntfyTopic: true,
      language: true,
    },
  })

  const wanted = recipients.filter((r) => pushChannel.wants(r, 'new_post'))
  if (wanted.length === 0) {
    return { recipientCount: recipients.length, tokenCount: 0, successCount: 0, failureCount: 0 }
  }

  const params = { author: post.author.name, group: post.group.name, excerpt: excerptText(post.content) }
  const totals = { tokenCount: 0, successCount: 0, failureCount: 0 }
  for (const [language, inLanguage] of groupByLanguage(wanted, settings.defaultLanguage)) {
    const result = await sendPush({
      type: 'new_post',
      recipients: inLanguage,
      message: i18n.getFixedT(language)(resolveMessageKey('new_post', params), params),
      language,
      settings,
      postId: post.id,
      triggeredByAdminId,
    })
    totals.tokenCount += result.tokenCount
    totals.successCount += result.successCount
    totals.failureCount += result.failureCount
  }

  return { recipientCount: recipients.length, ...totals }
}

// Notification history and the push delivery log grow by a row per recipient
// per event and were never trimmed; on a busy family they become the largest
// tables by far and slow every post or story deletion that has to clear its
// references in them. Nobody scrolls back this far: the in-app list is
// newest-first and the push log is a troubleshooting aid.
export const NOTIFICATION_RETENTION_DAYS = 365
export const PUSH_LOG_RETENTION_DAYS = 90

/** Deletes notification history and push-log rows past their retention. */
export async function pruneNotifications(now: Date = new Date()): Promise<{ notifications: number; pushLog: number }> {
  const daysAgo = (days: number) => new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
  const notifications = await prisma.notification.deleteMany({
    where: { createdAt: { lt: daysAgo(NOTIFICATION_RETENTION_DAYS) } },
  })
  const pushLog = await prisma.pushDeliveryLog.deleteMany({
    where: { createdAt: { lt: daysAgo(PUSH_LOG_RETENTION_DAYS) } },
  })
  return { notifications: notifications.count, pushLog: pushLog.count }
}
