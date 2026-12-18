import type { QueryClient } from '@tanstack/react-query'
import { chatConversationsQueryKey, chatMessagesQueryKey, chatUnreadConversationsQueryKey } from '@famlin/api-client'

// Where a notification (a push tap or a row in the Notifications list) leads.
export type NotificationTarget =
  | { kind: 'post'; postId: string }
  | { kind: 'story'; storyId: string }
  | { kind: 'conversation'; conversationId: string }
  | { kind: 'familyChat'; groupId: string }

// The fields a push's `data` or a Notification row may carry. A family chat
// push carries `relatedChatGroupId` (newer servers only); older servers send
// no target for it at all.
export interface NotificationTargetFields {
  relatedPostId?: string | null
  relatedStoryId?: string | null
  relatedChatConversationId?: string | null
  relatedChatGroupId?: string | null
}

export function notificationTarget(fields: NotificationTargetFields | null | undefined): NotificationTarget | null {
  if (!fields) return null
  if (fields.relatedChatConversationId)
    return { kind: 'conversation', conversationId: fields.relatedChatConversationId }
  if (fields.relatedChatGroupId) return { kind: 'familyChat', groupId: fields.relatedChatGroupId }
  if (fields.relatedPostId) return { kind: 'post', postId: fields.relatedPostId }
  if (fields.relatedStoryId) return { kind: 'story', storyId: fields.relatedStoryId }
  return null
}

export function notificationTargetRoute(target: NotificationTarget): { name: string; params: object } {
  switch (target.kind) {
    case 'conversation':
      return { name: 'DirectMessage', params: { conversationId: target.conversationId } }
    case 'familyChat':
      return { name: 'Chat', params: { groupId: target.groupId } }
    case 'post':
      return { name: 'PostDetail', params: { postId: target.postId } }
    case 'story':
      return { name: 'StoryViewer', params: { storyId: target.storyId } }
  }
}

// A notification means the thing it points at changed since we last fetched
// it, so the cache for it is stale whatever its age. Invalidating refetches
// a screen that is already open (navigating to a route with the same params
// reuses it rather than remounting) and makes a screen that opens next fetch
// instead of showing its cached copy (issue #606).
export function refreshNotificationTarget(queryClient: QueryClient, target: NotificationTarget) {
  const keys: (readonly unknown[])[] = [['notifications'], ['unread-count']]
  switch (target.kind) {
    case 'post':
      // ['comments', postId] is the prefix of the paged and per-asset threads.
      keys.push(['post', target.postId], ['comments', target.postId])
      break
    case 'story':
      keys.push(['story', target.storyId], ['stories'])
      break
    case 'conversation':
      keys.push(
        chatMessagesQueryKey(target.conversationId),
        chatConversationsQueryKey(),
        chatUnreadConversationsQueryKey()
      )
      break
    case 'familyChat':
      // The family's conversation id isn't in the push, so refresh every
      // conversation feed (only the open one actually refetches) plus the
      // pre-direct-messages per-group feed.
      keys.push(
        ['chat-messages'],
        ['chatMessages', target.groupId],
        chatConversationsQueryKey(),
        chatUnreadConversationsQueryKey(),
        ['chat-unread']
      )
      break
  }
  for (const queryKey of keys) void queryClient.invalidateQueries({ queryKey })
}
