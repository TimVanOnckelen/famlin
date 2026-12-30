import { QueryClient } from '@tanstack/react-query'
import { applyRealtimeSignal } from '../useRealtime'

function invalidatedKeys(signal: Parameters<typeof applyRealtimeSignal>[1]) {
  const client = new QueryClient()
  const spy = vi.spyOn(client, 'invalidateQueries').mockResolvedValue()
  applyRealtimeSignal(client, signal)
  return spy.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey))
}

it('reloads the notification list and badge on every signal', () => {
  expect(invalidatedKeys({ type: 'new_like_post', postId: 'p1' })).toEqual(['["notifications"]', '["unread-count"]'])
})

it('reloads chat lists for a chat message', () => {
  const keys = invalidatedKeys({ type: 'new_direct_message', chatConversationId: 'c1' })
  expect(keys).toEqual(
    expect.arrayContaining([
      '["chat-messages"]',
      '["chat-conversations"]',
      '["chat-unread-conversations"]',
      '["chatMessages"]',
    ])
  )
})

it("reloads only the commented post's thread", () => {
  expect(invalidatedKeys({ type: 'new_comment', postId: 'p9' })).toContain('["comments","p9"]')
  expect(invalidatedKeys({ type: 'new_post', postId: 'p9' })).not.toContain('["comments","p9"]')
})
