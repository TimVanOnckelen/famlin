import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { AddressInfo } from 'net'
import { notifyGroup } from '../src/services/notifications.js'
import {
  MAX_STREAMS_PER_USER,
  openRealtimeStream,
  publishRealtime,
  startRealtimeListener,
  realtimeStreamCount,
  type RealtimeEvent,
} from '../src/services/realtime.js'
import { prisma } from '../src/db.js'
import { updateSettings } from '../src/services/settings.js'
import { buildTestApp, createUser, authHeader, createGroupWithMember, addMember, createPost } from './helpers.js'

describe('GET /api/events', () => {
  let app: FastifyInstance
  let origin: string

  beforeAll(async () => {
    app = await buildTestApp()
    await updateSettings({ pushNotificationsEnabled: false, emailNotificationsEnabled: false })
    await app.listen({ port: 0, host: '127.0.0.1' })
    origin = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    await app.close()
  })

  // Opens the stream and collects the events it sends.
  async function openStream(user: Parameters<typeof authHeader>[0]) {
    const controller = new AbortController()
    const res = await fetch(`${origin}/api/events`, { headers: authHeader(user), signal: controller.signal })
    const events: { event: string; data: RealtimeEvent }[] = []
    const reader = res.body!.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const done = (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) return
          buffer += decoder.decode(value, { stream: true })
          let end: number
          while ((end = buffer.indexOf('\n\n')) >= 0) {
            const block = buffer.slice(0, end)
            buffer = buffer.slice(end + 2)
            const event = /^event: (.*)$/m.exec(block)?.[1]
            const data = /^data: (.*)$/m.exec(block)?.[1]
            if (event && data) events.push({ event, data: JSON.parse(data) })
          }
        }
      } catch {
        // aborted
      }
    })()
    const waitFor = async (count: number) => {
      for (let i = 0; i < 100 && events.length < count; i++) await new Promise((r) => setTimeout(r, 20))
      return events
    }
    return { res, events, waitFor, close: () => (controller.abort(), done) }
  }

  it('needs a session', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/events' })
    expect(res.statusCode).toBe(401)
  })

  it('signals a notification to its recipients only, without any content', async () => {
    const author = await createUser({ name: 'Alice' })
    const member = await createUser()
    const outsider = await createUser()
    const group = await createGroupWithMember(author)
    await addMember(group.id, member.id)
    const post = await createPost({ groupId: group.id, authorId: author.id, content: 'Top secret text' })

    const memberStream = await openStream(member)
    const outsiderStream = await openStream(outsider)
    expect(memberStream.res.status).toBe(200)
    expect(memberStream.res.headers.get('content-type')).toContain('text/event-stream')
    await memberStream.waitFor(1)
    await outsiderStream.waitFor(1)

    await notifyGroup({
      type: 'new_post',
      groupId: group.id,
      senderId: author.id,
      postId: post.id,
      params: { author: 'Alice', group: group.name, excerpt: 'Top secret text' },
    })

    const events = await memberStream.waitFor(2)
    expect(events.map((e) => e.event)).toEqual(['ready', 'notification'])
    expect(events[1].data).toMatchObject({ type: 'new_post', postId: post.id })
    expect(JSON.stringify(events[1].data)).not.toContain('secret')
    await new Promise((r) => setTimeout(r, 100))
    expect(outsiderStream.events.map((e) => e.event)).toEqual(['ready'])

    await memberStream.close()
    await outsiderStream.close()
    for (let i = 0; i < 50 && realtimeStreamCount() > 0; i++) await new Promise((r) => setTimeout(r, 20))
    expect(realtimeStreamCount()).toBe(0)
  })

  it('closes the oldest stream of a member who opens too many', async () => {
    const closedOrder: number[] = []
    const received: number[] = []
    const stops = Array.from({ length: MAX_STREAMS_PER_USER + 1 }, (_, n) =>
      openRealtimeStream('user-x', { send: () => received.push(n), close: () => closedOrder.push(n) })
    )
    expect(closedOrder).toEqual([0])
    await publishRealtime(['user-x', 'user-x'], { type: 'new_comment' })
    expect(received).toEqual(Array.from({ length: MAX_STREAMS_PER_USER }, (_, n) => n + 1))
    stops.forEach((stop) => stop())
    expect(realtimeStreamCount()).toBe(0)
  })

  it('delivers a signal raised by another container sharing the database', async () => {
    const received: RealtimeEvent[] = []
    const stopStream = openRealtimeStream('user-y', { send: (event) => received.push(event), close: () => {} })
    const stopListener = startRealtimeListener({ warn: () => {} })
    try {
      // Sent the way another container would: same channel, its own instance id.
      const payload = JSON.stringify({ i: 'another-container', u: ['user-y'], e: { type: 'new_chat_message' } })
      for (let i = 0; i < 50 && received.length === 0; i++) {
        await prisma.$executeRaw`SELECT pg_notify('famlin_realtime', ${payload})`
        await new Promise((r) => setTimeout(r, 50))
      }
      expect(received[0]).toEqual({ type: 'new_chat_message' })

      // Its own signals come back over the same channel and are not delivered twice.
      received.length = 0
      await publishRealtime(['user-y'], { type: 'new_comment' })
      await new Promise((r) => setTimeout(r, 200))
      expect(received).toEqual([{ type: 'new_comment' }])
    } finally {
      stopListener()
      stopStream()
    }
  })
})
