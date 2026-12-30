import { Expo, ExpoPushMessage } from 'expo-server-sdk'
import { prisma } from '../../db.js'
import i18n from '../../i18n/index.js'
import type { ChannelSendArgs, NotificationChannel, NotifyType, Recipient } from './types.js'
import { resolveBrandSettings } from '../branding/index.js'

const expo = new Expo()

export interface PushSendResult {
  tokenCount: number
  successCount: number
  failureCount: number
}

// Mentions, "on this day" memories, and new-media-assets alerts all reuse the
// closest existing preference column (comment activity / new post activity)
// rather than adding more boolean columns + admin UI toggles for an
// MVP-scale feature set.
export const PUSH_PREF_FIELD: Record<
  NotifyType,
  'pushOnNewPost' | 'pushOnNewComment' | 'pushOnNewLike' | 'pushOnChitchat' | 'pushOnStory' | 'pushOnGiftList'
> = {
  new_post: 'pushOnNewPost',
  new_comment: 'pushOnNewComment',
  new_like_post: 'pushOnNewLike',
  new_like_comment: 'pushOnNewLike',
  mention: 'pushOnNewComment',
  on_this_day: 'pushOnNewPost',
  new_media_assets: 'pushOnNewPost',
  new_chat_message: 'pushOnChitchat',
  new_direct_message: 'pushOnChitchat',
  trip_checkin: 'pushOnNewPost',
  album_photo: 'pushOnNewPost',
  new_story: 'pushOnStory',
  story_reply: 'pushOnNewComment',
  story_reaction: 'pushOnNewLike',
  gift_list_invite: 'pushOnGiftList',
  gift_draw: 'pushOnGiftList',
  gift_list_updated: 'pushOnGiftList',
}

// What the client's notification-tap handler routes on (mobile's
// usePushNotifications.ts). Keys are only ever added: older app builds ignore
// ones they don't know.
export function pushData(args: {
  postId: string | null
  storyId?: string | null
  chatConversationId?: string | null
  chatGroupId?: string | null
}): Record<string, string | null> {
  if (args.chatConversationId) return { relatedPostId: null, relatedChatConversationId: args.chatConversationId }
  if (args.chatGroupId) return { relatedPostId: null, relatedChatGroupId: args.chatGroupId }
  if (args.storyId) return { relatedPostId: args.postId, relatedStoryId: args.storyId }
  return { relatedPostId: args.postId }
}

// The actual send, plus its PushDeliveryLog write — shared by the organic
// NotificationChannel path (pushChannel.send, below) and the admin "resend
// push" content-moderation action (services/notifications.ts's
// resendPostPush), which calls this directly so it can read back the
// per-send counts the NotificationChannel interface's `Promise<void>`
// deliberately hides from callers that only iterate the generic channel
// list.
export async function sendPush(args: ChannelSendArgs): Promise<PushSendResult> {
  const {
    recipients,
    message,
    language,
    settings,
    postId,
    storyId,
    chatConversationId,
    chatGroupId,
    type,
    triggeredByAdminId,
  } = args
  const tokens = await prisma.pushToken.findMany({
    where: { userId: { in: recipients.map((r) => r.id) } },
  })
  const validTokens = tokens.filter((t) => Expo.isExpoPushToken(t.token))

  let successCount = 0
  let failureCount = 0

  if (validTokens.length > 0) {
    // The family name, when the admin set one (issue #164) — server-side, so
    // already-installed app versions show it too.
    const pushTitle =
      resolveBrandSettings(settings).name ||
      i18n.getFixedT(language ?? settings.defaultLanguage)('notifications.pushTitle')
    const messages: ExpoPushMessage[] = validTokens.map((t) => ({
      to: t.token,
      sound: 'default',
      title: pushTitle,
      body: message,
      // Lets the client's notification-tap handler navigate straight to the
      // relevant post (see mobile's usePushNotifications.ts).
      data: pushData({ postId, storyId, chatConversationId, chatGroupId }),
    }))

    const chunks = expo.chunkPushNotifications(messages)
    let cursor = 0
    for (const chunk of chunks) {
      try {
        const tickets = await expo.sendPushNotificationsAsync(chunk)
        const staleTokens: string[] = []
        const staleDeviceIds = new Set<string>()

        for (const [i, ticket] of tickets.entries()) {
          if (ticket.status === 'ok') {
            successCount += 1
            continue
          }
          failureCount += 1
          if (ticket.details?.error === 'DeviceNotRegistered') {
            const staleToken = validTokens[cursor + i]
            staleTokens.push(staleToken.token)
            if (staleToken.deviceId) staleDeviceIds.add(staleToken.deviceId)
          } else {
            console.error(
              `Push ticket error (${ticket.details?.error ?? 'unknown'}) for token ${validTokens[cursor + i].token}: ${ticket.message}`
            )
          }
        }

        if (staleTokens.length > 0) {
          await prisma.$transaction([
            prisma.pushToken.deleteMany({ where: { token: { in: staleTokens } } }),
            ...(staleDeviceIds.size > 0
              ? [prisma.device.deleteMany({ where: { id: { in: [...staleDeviceIds] } } })]
              : []),
          ])
        }
      } catch (err) {
        console.error('Failed to send push notifications', err)
        failureCount += chunk.length
      }
      cursor += chunk.length
    }
  }

  await prisma.pushDeliveryLog.create({
    data: {
      postId,
      notifyType: type,
      recipientCount: recipients.length,
      tokenCount: validTokens.length,
      successCount,
      failureCount,
      triggeredByAdminId: triggeredByAdminId ?? null,
    },
  })

  return { tokenCount: validTokens.length, successCount, failureCount }
}

export const pushChannel: NotificationChannel = {
  id: 'push',

  isEnabled(settings) {
    return settings.pushNotificationsEnabled
  },

  wants(recipient: Recipient, type: NotifyType) {
    return recipient[PUSH_PREF_FIELD[type]]
  },

  async send(args) {
    await sendPush(args)
  },
}
