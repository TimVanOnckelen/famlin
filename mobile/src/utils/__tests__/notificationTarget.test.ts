import { QueryClient } from '@tanstack/react-query'

import { notificationTarget, notificationTargetRoute, refreshNotificationTarget } from '../notificationTarget'

describe('notificationTarget', () => {
  it('reads every kind of target from push data or a notification row', () => {
    expect(notificationTarget({ relatedPostId: 'p1' })).toEqual({ kind: 'post', postId: 'p1' })
    expect(notificationTarget({ relatedPostId: null, relatedStoryId: 's1' })).toEqual({ kind: 'story', storyId: 's1' })
    expect(notificationTarget({ relatedPostId: null, relatedChatConversationId: 'c1' })).toEqual({
      kind: 'conversation',
      conversationId: 'c1',
    })
    expect(notificationTarget({ relatedPostId: null, relatedChatGroupId: 'g1' })).toEqual({
      kind: 'familyChat',
      groupId: 'g1',
    })
  })

  it('has no target for an older server family chat push', () => {
    expect(notificationTarget({ relatedPostId: null })).toBeNull()
    expect(notificationTarget({})).toBeNull()
    expect(notificationTarget(undefined)).toBeNull()
  })

  it('routes each target to its screen', () => {
    expect(notificationTargetRoute({ kind: 'post', postId: 'p1' })).toEqual({
      name: 'PostDetail',
      params: { postId: 'p1' },
    })
    expect(notificationTargetRoute({ kind: 'familyChat', groupId: 'g1' })).toEqual({
      name: 'Chat',
      params: { groupId: 'g1' },
    })
    expect(notificationTargetRoute({ kind: 'conversation', conversationId: 'c1' })).toEqual({
      name: 'DirectMessage',
      params: { conversationId: 'c1' },
    })
    expect(notificationTargetRoute({ kind: 'story', storyId: 's1' })).toEqual({
      name: 'StoryViewer',
      params: { storyId: 's1' },
    })
  })
})

describe('refreshNotificationTarget', () => {
  function seededClient() {
    const client = new QueryClient({ defaultOptions: { queries: { staleTime: Infinity } } })
    for (const key of [
      ['post', 'p1'],
      ['post', 'p2'],
      ['comments', 'p1', 'paged'],
      ['comments', 'p2', 'paged'],
      ['notifications'],
      ['unread-count'],
      ['chat-messages', 'c1'],
      ['chat-messages', 'c2'],
    ]) {
      client.setQueryData(key, {})
    }
    return client
  }
  const isStale = (client: QueryClient, key: unknown[]) => client.getQueryState(key)?.isInvalidated

  it('marks the post, its comments and the notification list stale, nothing else', () => {
    const client = seededClient()
    refreshNotificationTarget(client, { kind: 'post', postId: 'p1' })

    expect(isStale(client, ['post', 'p1'])).toBe(true)
    expect(isStale(client, ['comments', 'p1', 'paged'])).toBe(true)
    expect(isStale(client, ['notifications'])).toBe(true)
    expect(isStale(client, ['unread-count'])).toBe(true)
    expect(isStale(client, ['post', 'p2'])).toBe(false)
    expect(isStale(client, ['comments', 'p2', 'paged'])).toBe(false)
    expect(isStale(client, ['chat-messages', 'c1'])).toBe(false)
  })

  it('marks only the tapped conversation stale', () => {
    const client = seededClient()
    refreshNotificationTarget(client, { kind: 'conversation', conversationId: 'c1' })

    expect(isStale(client, ['chat-messages', 'c1'])).toBe(true)
    expect(isStale(client, ['chat-messages', 'c2'])).toBe(false)
    expect(isStale(client, ['post', 'p1'])).toBe(false)
  })

  it('marks every conversation feed stale for a family chat, whose conversation id the push lacks', () => {
    const client = seededClient()
    refreshNotificationTarget(client, { kind: 'familyChat', groupId: 'g1' })

    expect(isStale(client, ['chat-messages', 'c1'])).toBe(true)
    expect(isStale(client, ['chat-messages', 'c2'])).toBe(true)
  })
})
