import { randomUUID } from 'crypto'
import pg from 'pg'
import { prisma } from '../db.js'
import { config } from '../config.js'

// Live "something changed" signals for open apps (GET /api/events, server
// feature `realtimeEvents`).
//
// A signal never carries content: only what kind of thing happened and the
// ids needed to know which list to reload. The app then fetches through the
// ordinary endpoints, so every authorization rule stays where it already is.
// Who receives a signal is decided by the caller — today only notify()
// (services/notifications.ts), whose recipients are the members that got a
// notification about it and are therefore already allowed to know.
//
// With several containers on one database a member's stream may be held by
// another container than the one handling the write, so every signal is also
// sent through Postgres NOTIFY and each container LISTENs for the others'.

export interface RealtimeEvent {
  // A NotifyType (new_comment, new_chat_message, ...).
  type: string
  postId?: string | null
  storyId?: string | null
  chatConversationId?: string | null
  chatGroupId?: string | null
}

interface Stream {
  send: (event: RealtimeEvent) => void
  close: () => void
}

const CHANNEL = 'famlin_realtime'
// NOTIFY payloads are capped at 8000 bytes; ids are ~25 characters.
const IDS_PER_NOTIFY = 150
// Open tabs and devices per member. One more closes the oldest, so a member
// can never hold an unbounded number of sockets open.
export const MAX_STREAMS_PER_USER = 8

const instanceId = randomUUID()
const streams = new Map<string, Set<Stream>>()

export function openRealtimeStream(userId: string, stream: Stream): () => void {
  const mine = streams.get(userId) ?? new Set<Stream>()
  streams.set(userId, mine)
  if (mine.size >= MAX_STREAMS_PER_USER) {
    const oldest = mine.values().next().value
    if (oldest) {
      mine.delete(oldest)
      oldest.close()
    }
  }
  mine.add(stream)
  return () => {
    mine.delete(stream)
    if (mine.size === 0 && streams.get(userId) === mine) streams.delete(userId)
  }
}

export function closeAllRealtimeStreams() {
  for (const mine of streams.values()) for (const stream of [...mine]) stream.close()
  streams.clear()
}

export function realtimeStreamCount(): number {
  let count = 0
  for (const mine of streams.values()) count += mine.size
  return count
}

function deliverLocal(userIds: string[], event: RealtimeEvent) {
  for (const userId of userIds) {
    for (const stream of streams.get(userId) ?? []) {
      try {
        stream.send(event)
      } catch {
        // A stream that can't be written to is on its way out; its own
        // close handler removes it.
      }
    }
  }
}

// Fire-and-forget: a signal that fails to go out only means an app refreshes
// on its next poll instead of right away, so this never throws.
export async function publishRealtime(userIds: string[], event: RealtimeEvent): Promise<void> {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return
  deliverLocal(ids, event)
  try {
    for (let i = 0; i < ids.length; i += IDS_PER_NOTIFY) {
      const payload = JSON.stringify({ i: instanceId, u: ids.slice(i, i + IDS_PER_NOTIFY), e: event })
      await prisma.$executeRaw`SELECT pg_notify(${CHANNEL}, ${payload})`
    }
  } catch (err) {
    console.error('realtime: could not notify other containers', err instanceof Error ? err.message : err)
  }
}

// Called from server.ts (not buildApp(), so tests don't hold a connection
// open). Keeps one dedicated connection LISTENing and reconnects when it
// drops; signals sent while it is down are simply missed by this container.
export function startRealtimeListener(log: { warn: (obj: object, msg: string) => void }): () => void {
  let stopped = false
  let client: pg.Client | null = null
  let retry: NodeJS.Timeout | null = null

  const connect = async () => {
    if (stopped) return
    // pg parses the URI itself; only Prisma's `?schema=` would confuse it.
    const url = new URL(config.DATABASE_URL)
    url.searchParams.delete('schema')
    const next = new pg.Client({ connectionString: url.toString() })
    client = next
    const reconnect = () => {
      if (client !== next) return
      client = null
      next.end().catch(() => {})
      if (!stopped) retry = setTimeout(() => void connect(), 5000)
    }
    next.on('error', reconnect)
    next.on('end', reconnect)
    next.on('notification', (message) => {
      try {
        const parsed = JSON.parse(message.payload ?? '') as { i: string; u: string[]; e: RealtimeEvent }
        if (parsed.i !== instanceId) deliverLocal(parsed.u, parsed.e)
      } catch {
        // Not one of ours.
      }
    })
    try {
      await next.connect()
      await next.query(`LISTEN ${CHANNEL}`)
    } catch (err) {
      log.warn({ err }, 'realtime listener could not connect, retrying')
      reconnect()
    }
  }
  void connect()

  return () => {
    stopped = true
    if (retry) clearTimeout(retry)
    const current = client
    client = null
    current?.end().catch(() => {})
  }
}
