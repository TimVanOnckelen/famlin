import { getApiBaseUrl } from './client'
import { getStorageAdapter, TOKEN_KEY } from './storage'

// Live signals from the server (GET /api/events, server feature
// `realtimeEvents`): a Server-Sent Events stream telling an open app that one
// of its lists changed, so it reloads that list right away instead of on its
// next poll. A signal carries no content, only what happened and the ids
// that say which list.
//
// Read with fetch() rather than EventSource, which can't send the
// Authorization header. That needs a streaming response body, so this is for
// the web app; React Native's fetch has none and mobile keeps polling.

export interface RealtimeSignal {
  // A notification type: new_post, new_comment, new_chat_message, ...
  type: string
  postId?: string | null
  storyId?: string | null
  chatConversationId?: string | null
  chatGroupId?: string | null
}

export interface RealtimeHandlers {
  onSignal: (signal: RealtimeSignal) => void
  // The stream is open, or no longer is: drives how often the app polls.
  onStatus?: (connected: boolean) => void
}

const RETRY_MIN_MS = 2000
const RETRY_MAX_MS = 30_000

// Splits what has arrived so far into complete SSE blocks and the remainder.
export function parseSseBlocks(buffer: string): {
  events: { event: string; data: string }[]
  rest: string
} {
  const events: { event: string; data: string }[] = []
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n')
  const rest = blocks.pop() ?? ''
  for (const block of blocks) {
    let event = 'message'
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim()
      else if (line.startsWith('data:')) data.push(line.slice(5).trim())
    }
    if (data.length) events.push({ event, data: data.join('\n') })
  }
  return { events, rest }
}

// Opens the stream and keeps it open, reconnecting with a growing delay.
// Returns the function that closes it for good. It stops by itself when the
// session is refused (401/403) or the server has no such endpoint (404).
export function connectRealtime(handlers: RealtimeHandlers): () => void {
  // requires-feature: realtimeEvents
  const controller = new AbortController()
  let stopped = false
  let retryMs = RETRY_MIN_MS
  let timer: ReturnType<typeof setTimeout> | null = null

  const run = async () => {
    if (stopped) return
    let giveUp = false
    try {
      const baseUrl = getApiBaseUrl()
      const token = await getStorageAdapter().getItem(TOKEN_KEY)
      if (!baseUrl || !token) return
      const response = await fetch(`${baseUrl}/events`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'text/event-stream' },
        signal: controller.signal,
        cache: 'no-store',
      })
      if (!response.ok || !response.body) {
        giveUp = response.status === 401 || response.status === 403 || response.status === 404
        return
      }
      retryMs = RETRY_MIN_MS
      handlers.onStatus?.(true)
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        const parsed = parseSseBlocks(buffer + decoder.decode(value, { stream: true }))
        buffer = parsed.rest
        for (const { event, data } of parsed.events) {
          if (event !== 'notification') continue
          try {
            handlers.onSignal(JSON.parse(data) as RealtimeSignal)
          } catch {
            // A block this version doesn't understand.
          }
        }
      }
    } catch {
      // Network error or abort: retried below unless stopped.
    } finally {
      handlers.onStatus?.(false)
      if (!stopped && !giveUp) {
        timer = setTimeout(() => void run(), retryMs)
        retryMs = Math.min(retryMs * 2, RETRY_MAX_MS)
      }
    }
  }
  void run()

  return () => {
    stopped = true
    if (timer) clearTimeout(timer)
    controller.abort()
  }
}
