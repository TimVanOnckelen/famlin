import { randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ServerSettings } from '../src/services/settings.js'
import { prisma } from '../src/db.js'
import { pushData, sendPush } from '../src/services/notificationChannels/push.js'
import { createUser } from './helpers.js'

const { sendPushNotificationsAsync } = vi.hoisted(() => ({ sendPushNotificationsAsync: vi.fn() }))

vi.mock('expo-server-sdk', () => ({
  Expo: class {
    static isExpoPushToken() {
      return true
    }

    chunkPushNotifications(messages: unknown[]) {
      return [messages]
    }

    sendPushNotificationsAsync = sendPushNotificationsAsync
  },
}))

describe('push notification tap data', () => {
  beforeEach(() => {
    sendPushNotificationsAsync.mockReset()
    sendPushNotificationsAsync.mockResolvedValue([{ status: 'ok', id: 'ticket' }])
  })

  it('routes each kind of notification', () => {
    expect(pushData({ postId: 'p1' })).toEqual({ relatedPostId: 'p1' })
    expect(pushData({ postId: null, storyId: 's1' })).toEqual({ relatedPostId: null, relatedStoryId: 's1' })
    expect(pushData({ postId: null, chatConversationId: 'c1' })).toEqual({
      relatedPostId: null,
      relatedChatConversationId: 'c1',
    })
    // Family chat: a key of its own, since installed apps open a
    // relatedChatConversationId as a direct message.
    expect(pushData({ postId: null, chatGroupId: 'g1' })).toEqual({ relatedPostId: null, relatedChatGroupId: 'g1' })
  })

  it('sends the family chat group id with a family chat push', async () => {
    const user = await createUser()
    await prisma.pushToken.create({ data: { userId: user.id, token: `ExponentPushToken[${randomUUID()}]` } })

    await sendPush({
      type: 'new_chat_message',
      recipients: [
        {
          id: user.id,
          email: user.email,
          emailOnNewPost: true,
          emailOnNewComment: true,
          emailOnNewLike: true,
          pushOnNewPost: true,
          pushOnNewComment: true,
          pushOnNewLike: true,
          pushOnChitchat: true,
          pushOnStory: true,
          pushOnGiftList: true,
        },
      ],
      message: 'New chat message',
      settings: { defaultLanguage: 'en' } as ServerSettings,
      postId: null,
      chatGroupId: 'group-1',
    })

    expect(sendPushNotificationsAsync).toHaveBeenCalledTimes(1)
    const [messages] = sendPushNotificationsAsync.mock.calls[0]
    expect(messages[0].data).toEqual({ relatedPostId: null, relatedChatGroupId: 'group-1' })
  })
})
