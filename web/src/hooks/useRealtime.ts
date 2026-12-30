import { useEffect, useSyncExternalStore } from 'react'
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { connectRealtime, fetchServerInfo, serverSupports, type RealtimeSignal } from '@famlin/api-client'

// Live updates (GET /api/events, server feature `realtimeEvents`): the server
// signals that a list changed and the matching queries are reloaded at once.
// While the stream is open the polling those lists already do is slowed down
// (usePollInterval); it is kept, at a low rate, because a signal can be
// missed and some changes send none (the member's own actions in another tab,
// read receipts).

let connected = false
const listeners = new Set<() => void>()

function setConnected(next: boolean) {
  if (connected === next) return
  connected = next
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useRealtimeConnected(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => connected,
    () => false
  )
}

// How much slower a list polls while live signals cover it.
const LIVE_POLL_FACTOR = 10

// `refetchInterval` for a list the live stream covers: the given interval
// without a stream, ten times as long with one.
export function usePollInterval(ms: number | false): number | false {
  const live = useRealtimeConnected()
  return ms === false ? false : live ? ms * LIVE_POLL_FACTOR : ms
}

const CHAT_TYPES = new Set(['new_chat_message', 'new_direct_message'])
const STORY_TYPES = new Set(['new_story', 'story_reply', 'story_reaction'])
const COMMENT_TYPES = new Set(['new_comment', 'mention', 'trip_checkin', 'album_photo', 'new_like_comment'])

// Which cached lists a signal makes stale.
export function applyRealtimeSignal(client: QueryClient, signal: RealtimeSignal) {
  const invalidate = (queryKey: unknown[]) => void client.invalidateQueries({ queryKey })
  invalidate(['notifications'])
  invalidate(['unread-count'])
  if (CHAT_TYPES.has(signal.type)) {
    for (const key of [
      'chatMessages',
      'chat-messages',
      'chat-conversations',
      'chat-unread',
      'chat-unread-conversations',
    ])
      invalidate([key])
  }
  if (STORY_TYPES.has(signal.type)) invalidate(['stories'])
  if (COMMENT_TYPES.has(signal.type) && signal.postId) invalidate(['comments', signal.postId])
}

// Mounted once for the signed-in app (App.tsx).
export function useRealtime() {
  const client = useQueryClient()
  const serverInfo = useQuery({ queryKey: ['server-info'], queryFn: fetchServerInfo })
  const supported = serverSupports(serverInfo.data, 'realtimeEvents')
  useEffect(() => {
    if (!supported) return
    const stop = connectRealtime({
      onSignal: (signal) => applyRealtimeSignal(client, signal),
      onStatus: setConnected,
    })
    return () => {
      stop()
      setConnected(false)
    }
  }, [supported, client])
}
