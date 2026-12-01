import crypto from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { config } from '../src/config.js'
import { emitDomainEvent } from '../src/events.js'
import { buildTestApp, createUser, createGroup, addMember, authHeader } from './helpers.js'
import {
  __setAllowLoopbackForTests,
  isBlockedAddress,
  validateWebhookUrl,
} from '../src/services/webhooks/addressGuard.js'
import { signWebhookBody } from '../src/services/webhooks/signing.js'
import { webhookConfig } from '../src/services/webhooks/config.js'
import {
  enqueueWebhookDelivery,
  processDueWebhookDeliveries,
  pruneWebhookDeliveries,
  startWebhookWorker,
} from '../src/services/webhooks/queue.js'
import { WEBHOOK_EVENTS } from '../src/services/webhooks/events.js'
import { alertDeps, computeActiveAlerts, sendAlertEmails } from '../src/services/systemAlerts.js'

type User = Awaited<ReturnType<typeof createUser>>

// A local receiver whose behaviour each test sets.
interface Received {
  headers: http.IncomingHttpHeaders
  body: string
  path: string
}
let received: Received[] = []
let mode: 'ok' | 'fail' | 'redirect' | 'slow' = 'ok'
let server: http.Server
let baseUrl: string
const defaultConfig = { ...webhookConfig }

let app: FastifyInstance
let admin: User

beforeAll(async () => {
  __setAllowLoopbackForTests(true)
  server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (c) => (body += c))
    req.on('end', () => {
      received.push({ headers: req.headers, body, path: req.url ?? '' })
      if (req.url?.startsWith('/redirected')) {
        res.writeHead(200).end('should never be reached')
      } else if (mode === 'ok') res.writeHead(200).end('ok')
      else if (mode === 'fail') res.writeHead(500).end('nope')
      else if (mode === 'redirect') res.writeHead(302, { Location: `${baseUrl}/redirected` }).end()
      else setTimeout(() => res.writeHead(200).end('late'), 3000)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  app = await buildTestApp()
  admin = await createUser({ isAdmin: true })
})

afterAll(async () => {
  __setAllowLoopbackForTests(false)
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
  await app.close()
})

beforeEach(async () => {
  // The queue is global: start every test from an empty one.
  await prisma.webhook.deleteMany({})
  received = []
  mode = 'ok'
  Object.assign(webhookConfig, defaultConfig)
})

const FAR_FUTURE = () => new Date(Date.now() + 365 * 24 * 3600 * 1000)

async function makeHook(groupId: string, over: Partial<{ events: string[]; url: string; enabled: boolean }> = {}) {
  return prisma.webhook.create({
    data: {
      groupId,
      url: over.url ?? `${baseUrl}/hook`,
      secret: 'whsec_testsecret',
      events: over.events ?? [...WEBHOOK_EVENTS],
      enabled: over.enabled ?? true,
    },
  })
}

async function deliveries(webhookId: string) {
  return prisma.webhookDelivery.findMany({ where: { webhookId }, orderBy: { createdAt: 'asc' } })
}

// Polls until the subscriber has enqueued `n` rows for the hook.
async function waitForRows(webhookId: string, n: number) {
  await vi.waitFor(async () => expect((await deliveries(webhookId)).length).toBe(n))
}

// Lets already-emitted events finish their (DB-only) handling.
const settle = () => new Promise((resolve) => setTimeout(resolve, 150))

async function setup() {
  const author = await createUser({ name: 'Author' })
  const member = await createUser({ name: 'Member' })
  const group = await createGroup()
  await addMember(group.id, author.id)
  await addMember(group.id, member.id)
  await addMember(group.id, admin.id)
  const hook = await makeHook(group.id)
  return { author, member, group, hook }
}

async function makeCircle(groupId: string, userIds: string[]) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/admin/groups/${groupId}/circles`,
    headers: authHeader(admin),
    payload: { name: 'Inner', userIds },
  })
  expect(res.statusCode).toBeLessThan(300)
  return res.json() as { id: string }
}

function post(user: User, payload: Record<string, unknown>) {
  return app.inject({ method: 'POST', url: '/api/posts', headers: authHeader(user), payload })
}

describe('address guard', () => {
  const own = ['192.168.50.7', 'fd00::7']

  it.each([
    ['127.0.0.1', true],
    ['127.255.255.254', true],
    ['0.0.0.0', true],
    ['169.254.169.254', true],
    ['224.0.0.1', true],
    ['255.255.255.255', true],
    ['::1', true],
    ['::', true],
    ['fe80::1', true],
    ['febf::1', true],
    ['ff02::1', true],
    ['::ffff:127.0.0.1', true],
    ['::ffff:7f00:1', true],
    ['::ffff:169.254.169.254', true],
    ['::ffff:a9fe:a9fe', true],
    ['64:ff9b::7f00:1', true],
    ['100.100.100.200', true], // Alibaba metadata
    ['100.100.100.201', false],
    ['100.64.0.5', false], // CGNAT can be a LAN (Tailscale)
    ['fd00:ec2::254', true], // AWS IMDS IPv6
    ['fd00:ec3::254', false],
    ['2002:7f00:0001::1', true], // 6to4 of 127.0.0.1
    ['2002:a9fe:a9fe::1', true], // 6to4 of 169.254.169.254
    ['2002:c0a8:0105::1', false], // 6to4 of 192.168.1.5
    ['2001:0:4136:e378:8000:63bf:80ff:fefe', true], // Teredo client 127.0.1.1
    ['2001:0:4136:e378:8000:63bf:3f57:fefd', false], // Teredo client 192.168.1.2
    ['not-an-ip', true],
    ['192.168.50.7', true], // the server's own address
    ['::ffff:192.168.50.7', true],
    ['fd00::7', true],
    ['192.168.1.5', false],
    ['10.0.0.8', false],
    ['172.16.4.4', false],
    ['8.8.8.8', false],
    ['fd00::8', false],
    ['2606:4700:4700::1111', false],
    ['::ffff:192.168.1.5', false],
  ])('%s blocked=%s', (ip, blocked) => {
    __setAllowLoopbackForTests(false)
    try {
      expect(isBlockedAddress(ip, own)).toBe(blocked)
    } finally {
      __setAllowLoopbackForTests(true)
    }
  })

  it("blocks the machine's real interface addresses", () => {
    __setAllowLoopbackForTests(false)
    try {
      expect(isBlockedAddress('127.0.0.1')).toBe(true)
    } finally {
      __setAllowLoopbackForTests(true)
    }
  })

  it('cannot enable the loopback test override outside NODE_ENV=test', () => {
    const original = config.NODE_ENV
    ;(config as { NODE_ENV: string }).NODE_ENV = 'production'
    try {
      expect(() => __setAllowLoopbackForTests(true)).toThrow()
    } finally {
      ;(config as { NODE_ENV: string }).NODE_ENV = original
    }
  })

  it('validates URLs: scheme, host, blocked literals; allows LAN and unresolvable hosts', async () => {
    __setAllowLoopbackForTests(false)
    try {
      await expect(validateWebhookUrl('ftp://example.com/x')).rejects.toMatchObject({ code: 'webhookUrlInvalid' })
      await expect(validateWebhookUrl('not a url')).rejects.toMatchObject({ code: 'webhookUrlInvalid' })
      await expect(validateWebhookUrl('http://127.0.0.1:8123/x')).rejects.toMatchObject({ code: 'webhookUrlBlocked' })
      await expect(validateWebhookUrl('http://[::1]/x')).rejects.toMatchObject({ code: 'webhookUrlBlocked' })
      await expect(validateWebhookUrl('http://localhost/x')).rejects.toMatchObject({ code: 'webhookUrlBlocked' })
      await expect(validateWebhookUrl('http://169.254.169.254/latest')).rejects.toMatchObject({
        code: 'webhookUrlBlocked',
      })
      await expect(validateWebhookUrl('http://2130706433/')).rejects.toMatchObject({ code: 'webhookUrlBlocked' })
      await expect(validateWebhookUrl('http://192.168.1.5:8123/api/webhook/abc')).resolves.toContain('192.168.1.5')
      await expect(validateWebhookUrl('http://does-not-exist.invalid/x')).resolves.toContain('does-not-exist.invalid')
    } finally {
      __setAllowLoopbackForTests(true)
    }
  })
})

describe('signing and delivery', () => {
  it('sends an ID-only payload with a verifiable HMAC signature', async () => {
    const { author, group, hook } = await setup()
    const res = await post(author, { groupId: group.id, content: 'Secret family words', type: 'MILESTONE' })
    expect(res.statusCode).toBe(200)
    await waitForRows(hook.id, 1)
    expect(await processDueWebhookDeliveries()).toBe(1)

    expect(received).toHaveLength(1)
    const [req] = received
    const body = JSON.parse(req.body)
    expect(body).toMatchObject({
      event: 'post.created',
      groupId: group.id,
      data: { postId: res.json().id, postType: 'MILESTONE', actorId: author.id },
    })
    expect(Object.keys(body).sort()).toEqual(['data', 'event', 'groupId', 'id', 'occurredAt'])
    expect(req.body).not.toContain('Secret family words')
    expect(req.headers['x-famlin-event']).toBe('post.created')
    expect(req.headers['x-famlin-delivery']).toBe(body.id)
    expect(req.headers['user-agent']).toBe('famlin-webhooks')
    const ts = String(req.headers['x-famlin-timestamp'])
    const expected = `sha256=${crypto.createHmac('sha256', 'whsec_testsecret').update(`${ts}.${req.body}`).digest('hex')}`
    expect(req.headers['x-famlin-signature']).toBe(expected)
    expect(signWebhookBody('whsec_testsecret', ts, req.body)).toBe(expected)
    expect(signWebhookBody('another-secret', ts, req.body)).not.toBe(expected)

    const [row] = await deliveries(hook.id)
    expect(row).toMatchObject({ status: 'success', httpStatus: 200, attempt: 1, errorCode: null })
  })

  it('only delivers to enabled webhooks subscribed to the event, of that family', async () => {
    const { author, group, hook } = await setup()
    const other = await createGroup()
    await addMember(other.id, author.id)
    const wrongEvent = await makeHook(group.id, { events: ['comment.created'] })
    const disabled = await makeHook(group.id, { enabled: false })
    const otherFamily = await makeHook(other.id)

    await post(author, { groupId: group.id, content: 'hello' })
    await waitForRows(hook.id, 1)
    await settle()
    for (const h of [wrongEvent, disabled, otherFamily]) expect(await deliveries(h.id)).toHaveLength(0)
  })

  it('retries with 30s, 2m, 10m, 1h, 6h backoff, then gives up after 6 attempts', async () => {
    const { group, hook } = await setup()
    mode = 'fail'
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, { postId: 'p', postType: 'UPDATE', actorId: 'a' })

    const delays = [30_000, 120_000, 600_000, 3_600_000, 21_600_000]
    for (let attempt = 1; attempt <= 6; attempt++) {
      expect(await processDueWebhookDeliveries(FAR_FUTURE())).toBe(1)
      const rows = await deliveries(hook.id)
      const failed = rows.find((r) => r.attempt === attempt)!
      expect(failed).toMatchObject({ status: 'failed', httpStatus: 500, errorCode: 'http_status' })
      if (attempt <= 5) {
        const next = rows.find((r) => r.attempt === attempt + 1)!
        expect(next.status).toBe('pending')
        expect(next.nextAttemptAt!.getTime() - failed.attemptedAt!.getTime()).toBe(delays[attempt - 1])
        expect(failed.nextAttemptAt).toBeNull()
      } else {
        expect(rows).toHaveLength(6)
        expect(failed.nextAttemptAt).toBeNull()
      }
    }
    expect(new Set((await deliveries(hook.id)).map((r) => r.deliveryId)).size).toBe(1)
    expect(await processDueWebhookDeliveries(FAR_FUTURE())).toBe(0)
    expect((await prisma.webhook.findUnique({ where: { id: hook.id } }))!.consecutiveFailures).toBe(1)
  })

  it('does not send before the retry is due, and a success resets the failure count', async () => {
    const { group, hook } = await setup()
    mode = 'fail'
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
    expect(await processDueWebhookDeliveries()).toBe(1)
    expect(await processDueWebhookDeliveries()).toBe(0)
    expect(received).toHaveLength(1)

    mode = 'ok'
    expect(await processDueWebhookDeliveries(FAR_FUTURE())).toBe(1)
    const hookRow = await prisma.webhook.findUnique({ where: { id: hook.id } })
    expect(hookRow!.consecutiveFailures).toBe(0)
  })

  it('two overlapping worker ticks never send the same row twice', async () => {
    const { group, hook } = await setup()
    for (let i = 0; i < 6; i++) await enqueueWebhookDelivery(hook.id, 'post.created', group.id, { i })
    const [a, b] = await Promise.all([processDueWebhookDeliveries(), processDueWebhookDeliveries()])
    expect(a + b).toBe(6)
    expect(received).toHaveLength(6)
    expect(new Set(received.map((r) => JSON.parse(r.body).id)).size).toBe(6)
  })

  it('auto-disables after 5 consecutive failed deliveries, drops pending rows and raises an alert', async () => {
    const { group, hook } = await setup()
    mode = 'fail'
    const savedDelays = webhookConfig.retryDelaysMs
    // A failed attempt with retries left doesn't count; test deliveries never do.
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
    await enqueueWebhookDelivery(hook.id, 'webhook.test', group.id, {})
    await processDueWebhookDeliveries()
    expect((await prisma.webhook.findUnique({ where: { id: hook.id } }))!.consecutiveFailures).toBe(0)
    await prisma.webhookDelivery.deleteMany({ where: { webhookId: hook.id } })

    webhookConfig.retryDelaysMs = []
    try {
      await prisma.webhook.update({ where: { id: hook.id }, data: { consecutiveFailures: 4 } })
      await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
      await processDueWebhookDeliveries(FAR_FUTURE())
    } finally {
      webhookConfig.retryDelaysMs = savedDelays
    }

    const row = await prisma.webhook.findUnique({ where: { id: hook.id } })
    expect(row).toMatchObject({ enabled: false, disabledReason: 'auto', consecutiveFailures: 5 })
    expect((await deliveries(hook.id)).filter((r) => r.status === 'pending')).toHaveLength(0)

    const alerts = await computeActiveAlerts()
    const alert = alerts.find((a) => a.condition === 'webhook_disabled')
    expect(alert?.params.count).toBeGreaterThanOrEqual(1)

    const statusAlerts = await app.inject({
      method: 'GET',
      url: '/api/admin/status/alerts',
      headers: authHeader(admin),
    })
    expect(statusAlerts.json().alerts.map((a: { condition: string }) => a.condition)).toContain('webhook_disabled')

    const sendMail = vi.fn().mockResolvedValue(undefined)
    vi.spyOn(alertDeps, 'createTransporter').mockResolvedValue({ sendMail, close: vi.fn() } as never)
    await prisma.systemAlert.deleteMany({})
    const emailed = await sendAlertEmails([alert!])
    expect(emailed).toEqual(['webhook_disabled'])
    expect(sendMail.mock.calls[0][0].text).toMatch(/webhook/i)
    vi.restoreAllMocks()

    // Re-enabling clears it.
    const patched = await app.inject({
      method: 'PATCH',
      url: `/api/admin/webhooks/${hook.id}`,
      headers: authHeader(admin),
      payload: { enabled: true },
    })
    expect(patched.json().webhook).toMatchObject({ enabled: true, consecutiveFailures: 0, disabledReason: null })
    await prisma.webhook.update({ where: { id: hook.id }, data: { enabled: false, disabledReason: null } })
  })

  it('never follows a redirect: a 3xx is a failure', async () => {
    const { group, hook } = await setup()
    mode = 'redirect'
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
    await processDueWebhookDeliveries()
    const [row] = await deliveries(hook.id)
    expect(row).toMatchObject({ status: 'failed', httpStatus: 302, errorCode: 'redirect' })
    expect(received.map((r) => r.path)).toEqual(['/hook'])
  })

  it('times out slow targets', async () => {
    const { group, hook } = await setup()
    mode = 'slow'
    webhookConfig.requestTimeoutMs = 200
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
    await processDueWebhookDeliveries()
    const [row] = await deliveries(hook.id)
    expect(row).toMatchObject({ status: 'failed', errorCode: 'timeout', httpStatus: null })
    expect(row.durationMs).toBeLessThan(2000)
  })

  it('refuses blocked addresses at send time', async () => {
    const { group } = await setup()
    const metadata = await makeHook(group.id, { url: 'http://169.254.169.254/latest/meta-data' })
    await enqueueWebhookDelivery(metadata.id, 'post.created', group.id, {})
    __setAllowLoopbackForTests(false)
    const loopback = await makeHook(group.id)
    await enqueueWebhookDelivery(loopback.id, 'post.created', group.id, {})
    await processDueWebhookDeliveries()
    __setAllowLoopbackForTests(true)
    for (const h of [metadata, loopback]) {
      expect((await deliveries(h.id))[0]).toMatchObject({ status: 'failed', errorCode: 'blocked_address' })
    }
    expect(received).toHaveLength(0)
  })

  it('a disabled webhook does not send what was already queued', async () => {
    const { group, hook } = await setup()
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
    await prisma.webhook.update({ where: { id: hook.id }, data: { enabled: false } })
    await processDueWebhookDeliveries()
    expect(received).toHaveLength(0)
    expect((await deliveries(hook.id))[0]).toMatchObject({ status: 'failed', errorCode: 'webhook_disabled' })
  })

  it('does not slow or fail the emitting request when the target is down or slow', async () => {
    const { author, group } = await setup()
    const dead = await makeHook(group.id, { url: 'http://127.0.0.1:1/hook' })
    mode = 'slow'
    webhookConfig.requestTimeoutMs = 1500
    const stop = startWebhookWorker({ error: () => {} })
    try {
      const started = Date.now()
      const res = await post(author, { groupId: group.id, content: 'quick' })
      expect(res.statusCode).toBe(200)
      expect(Date.now() - started).toBeLessThan(1000)
      await vi.waitFor(async () => expect((await deliveries(dead.id)).some((r) => r.status === 'failed')).toBe(true), {
        timeout: 5000,
      })
    } finally {
      stop()
    }
  })

  it('prunes deliveries older than 30 days', async () => {
    const { group, hook } = await setup()
    await enqueueWebhookDelivery(hook.id, 'post.created', group.id, {})
    await prisma.webhookDelivery.create({
      data: {
        webhookId: hook.id,
        deliveryId: 'old',
        event: 'post.created',
        payload: {},
        status: 'failed',
        createdAt: new Date(Date.now() - 31 * 24 * 3600 * 1000),
      },
    })
    expect(await pruneWebhookDeliveries()).toBe(1)
    expect(await deliveries(hook.id)).toHaveLength(1)
  })
})

describe('events to payloads', () => {
  it('post.updated, post.deleted, comment.created, reaction.added, event.rsvp, member.joined', async () => {
    const { author, member, group, hook } = await setup()
    const created = await post(author, { groupId: group.id, content: 'v1' })
    const postId = created.json().id

    await app.inject({
      method: 'PATCH',
      url: `/api/posts/${postId}`,
      headers: authHeader(author),
      payload: { content: 'v2' },
    })
    const comment = await app.inject({
      method: 'POST',
      url: `/api/posts/${postId}/comments`,
      headers: authHeader(member),
      payload: { content: 'nice' },
    })
    await app.inject({
      method: 'POST',
      url: `/api/posts/${postId}/like`,
      headers: authHeader(member),
      payload: { type: 'LOVE' },
    })
    await app.inject({
      method: 'POST',
      url: `/api/comments/${comment.json().id}/like`,
      headers: authHeader(author),
      payload: {},
    })
    const event = await post(author, {
      groupId: group.id,
      content: 'Lunch',
      type: 'EVENT',
      typeData: { startsAt: '2030-06-02T12:00:00Z' },
    })
    await app.inject({
      method: 'POST',
      url: `/api/posts/${event.json().id}/interactions`,
      headers: authHeader(member),
      payload: { key: 'rsvp', value: 'yes' },
    })
    const joiner = await createUser()
    const added = await app.inject({
      method: 'POST',
      url: `/api/admin/groups/${group.id}/members`,
      headers: authHeader(admin),
      payload: { userId: joiner.id },
    })
    expect(added.statusCode).toBe(200)
    await app.inject({ method: 'DELETE', url: `/api/posts/${postId}`, headers: authHeader(author) })

    await waitForRows(hook.id, 9)
    const rows = await deliveries(hook.id)
    const by = (e: string) => rows.filter((r) => r.event === e).map((r) => (r.payload as { data: unknown }).data)
    expect(by('post.created')).toHaveLength(2)
    expect(by('post.updated')).toEqual([{ postId, postType: 'UPDATE', actorId: author.id }])
    expect(by('post.deleted')).toEqual([{ postId }])
    expect(by('comment.created')).toEqual([
      { commentId: comment.json().id, postId, postType: 'UPDATE', actorId: member.id },
    ])
    expect(by('reaction.added')).toEqual(
      expect.arrayContaining([
        { postId, commentId: null, postType: 'UPDATE', reactionType: 'LOVE', actorId: member.id },
        { postId, commentId: comment.json().id, postType: 'UPDATE', reactionType: 'LIKE', actorId: author.id },
      ])
    )
    expect(by('event.rsvp')).toEqual([
      { postId: event.json().id, postType: 'EVENT', response: 'yes', actorId: member.id },
    ])
    expect(by('member.joined')).toEqual([{ userId: joiner.id }])
  })

  it('member.joined fires on invite accept and register, not when already a member', async () => {
    const { group, hook } = await setup()
    const invite = await prisma.invite.create({
      data: { token: crypto.randomUUID(), groupId: group.id, createdById: admin.id },
    })
    const reg = await app.inject({
      method: 'POST',
      url: `/api/invites/${invite.token}/register`,
      payload: { name: 'Newbie', email: `new-${crypto.randomUUID()}@example.com`, password: 'supersecret123' },
    })
    expect(reg.statusCode).toBe(200)
    const secondInvite = await prisma.invite.create({
      data: { token: crypto.randomUUID(), groupId: group.id, createdById: admin.id },
    })
    const existing = await createUser()
    await addMember(group.id, existing.id)
    await app.inject({
      method: 'POST',
      url: `/api/invites/${secondInvite.token}/accept`,
      headers: authHeader(existing),
    })
    const outsider = await createUser()
    const thirdInvite = await prisma.invite.create({
      data: { token: crypto.randomUUID(), groupId: group.id, createdById: admin.id },
    })
    await app.inject({ method: 'POST', url: `/api/invites/${thirdInvite.token}/accept`, headers: authHeader(outsider) })

    await waitForRows(hook.id, 2)
    await settle()
    const rows = await deliveries(hook.id)
    const joined = rows.map((r) => (r.payload as { data: { userId: string } }).data.userId)
    expect(joined).toContain(outsider.id)
    expect(joined).not.toContain(existing.id)
    expect(rows).toHaveLength(2)
  })

  it('story.created fires once per family for a whole-family story', async () => {
    const { author, group, hook } = await setup()
    const story = await prisma.story.create({
      data: {
        authorId: author.id,
        groupId: group.id,
        imageUrl: '/uploads/x.jpg',
        expiresAt: new Date(Date.now() + 1e6),
      },
    })
    emitDomainEvent('story.created', {
      stories: [{ storyId: story.id, groupId: group.id, groupName: 'G' }],
      authorId: author.id,
      authorName: 'A',
      circleId: null,
      createdAt: new Date(),
    })
    await waitForRows(hook.id, 1)
    expect((await deliveries(hook.id))[0].payload).toMatchObject({
      event: 'story.created',
      data: { storyId: story.id, actorId: author.id },
    })
  })

  it('a cross-posted post fires once per family, each with its own post id', async () => {
    const { author, group, hook } = await setup()
    const other = await createGroup()
    await addMember(other.id, author.id)
    const otherHook = await makeHook(other.id)

    const res = await post(author, { groupIds: [group.id, other.id], content: 'both' })
    expect(res.statusCode).toBe(200)
    await waitForRows(hook.id, 1)
    await waitForRows(otherHook.id, 1)
    const siblings = await prisma.post.findMany({ where: { content: 'both', authorId: author.id } })
    expect(siblings).toHaveLength(2)
    const a = (await deliveries(hook.id))[0].payload as { data: { postId: string }; groupId: string }
    const b = (await deliveries(otherHook.id))[0].payload as { data: { postId: string }; groupId: string }
    expect(a.groupId).toBe(group.id)
    expect(b.groupId).toBe(other.id)
    expect(a.data.postId).not.toBe(b.data.postId)
    expect(siblings.map((s) => s.id).sort()).toEqual([a.data.postId, b.data.postId].sort())

    // Author edit and delete fan out too — once per family.
    await app.inject({
      method: 'PATCH',
      url: `/api/posts/${a.data.postId}`,
      headers: authHeader(author),
      payload: { content: 'both v2' },
    })
    await app.inject({ method: 'DELETE', url: `/api/posts/${a.data.postId}`, headers: authHeader(author) })
    await waitForRows(hook.id, 3)
    await waitForRows(otherHook.id, 3)
    await settle()
    expect((await deliveries(hook.id)).map((r) => r.event)).toEqual(['post.created', 'post.updated', 'post.deleted'])
    expect((await deliveries(otherHook.id)).map((r) => r.event)).toEqual([
      'post.created',
      'post.updated',
      'post.deleted',
    ])
  })

  it('a trip check-in is delivered once per family it lands in', async () => {
    const { author, group, hook } = await setup()
    const other = await createGroup()
    await addMember(other.id, author.id)
    const otherHook = await makeHook(other.id)
    const today = new Date().toISOString().slice(0, 10)
    const trip = await post(author, {
      groupIds: [group.id, other.id],
      content: 'Trip',
      type: 'TRIP',
      typeData: { title: 'Alps', startDate: today },
    })
    expect(trip.statusCode).toBe(200)
    await waitForRows(hook.id, 1)
    await waitForRows(otherHook.id, 1)

    const checkin = await app.inject({
      method: 'POST',
      url: `/api/posts/${trip.json().id}/interactions`,
      headers: authHeader(author),
      payload: { key: 'checkin', value: { place: 'Geneva' } },
    })
    expect(checkin.statusCode).toBe(200)
    await waitForRows(hook.id, 2)
    await waitForRows(otherHook.id, 2)
    await settle()
    for (const h of [hook, otherHook]) {
      const rows = (await deliveries(h.id)).filter((r) => r.event === 'comment.created')
      expect(rows).toHaveLength(1)
      const payload = rows[0].payload as { data: Record<string, string>; groupId: string }
      expect(payload.groupId).toBe(h.groupId)
      expect(payload.data).toMatchObject({ postType: 'TRIP', actorId: author.id })
      const sibling = await prisma.post.findFirstOrThrow({ where: { groupId: h.groupId, type: 'TRIP' } })
      expect(payload.data.postId).toBe(sibling.id)
    }
  })
})

describe('fails closed for circle and gift-list content', () => {
  it('delivers nothing for any event type on a circle post, its comments, reactions, RSVPs or stories', async () => {
    const { author, member, group, hook } = await setup()
    const circle = await makeCircle(group.id, [author.id, member.id])

    const created = await post(author, { groupId: group.id, circleId: circle.id, content: 'circle only' })
    expect(created.statusCode).toBe(200)
    const postId = created.json().id
    const circleEvent = await post(author, {
      groupId: group.id,
      circleId: circle.id,
      content: 'Circle lunch',
      type: 'EVENT',
      typeData: { startsAt: '2030-06-02T12:00:00Z' },
    })
    expect(circleEvent.statusCode).toBe(200)

    // post.updated
    await app.inject({
      method: 'PATCH',
      url: `/api/posts/${postId}`,
      headers: authHeader(author),
      payload: { content: 'x' },
    })
    // comment.created
    await app.inject({
      method: 'POST',
      url: `/api/posts/${postId}/comments`,
      headers: authHeader(member),
      payload: { content: 'hi' },
    })
    // reaction.added (post)
    await app.inject({ method: 'POST', url: `/api/posts/${postId}/like`, headers: authHeader(member), payload: {} })
    // event.rsvp
    const rsvp = await app.inject({
      method: 'POST',
      url: `/api/posts/${circleEvent.json().id}/interactions`,
      headers: authHeader(member),
      payload: { key: 'rsvp', value: 'yes' },
    })
    expect(rsvp.statusCode).toBe(200)
    // story.created (circle story)
    const story = await prisma.story.create({
      data: {
        authorId: author.id,
        groupId: group.id,
        circleId: circle.id,
        imageUrl: '/uploads/c.jpg',
        expiresAt: new Date(Date.now() + 1e6),
      },
    })
    emitDomainEvent('story.created', {
      stories: [{ storyId: story.id, groupId: group.id, groupName: 'G' }],
      authorId: author.id,
      authorName: 'A',
      circleId: circle.id,
      createdAt: new Date(),
    })
    // The same story event WITHOUT circle info on the bus: the DB lookup still blocks it.
    emitDomainEvent('story.created', {
      stories: [{ storyId: story.id, groupId: group.id, groupName: 'G' }],
      authorId: author.id,
      authorName: 'A',
      circleId: null,
      createdAt: new Date(),
    })
    // Events that don't carry the audience on the bus resolve it from the DB.
    emitDomainEvent('reaction.added', {
      targetKind: 'post',
      postId,
      commentId: null,
      groupId: group.id,
      groupName: 'G',
      targetAuthorId: author.id,
      targetContent: null,
      reactorId: member.id,
      reactorName: 'M',
      reactionType: 'LIKE',
    })
    emitDomainEvent('comment.created', {
      commentId: 'c1',
      postId,
      postAuthorId: author.id,
      groupId: group.id,
      groupName: 'G',
      authorId: member.id,
      authorName: 'M',
      content: 'x',
      hasAttachment: false,
      parentId: null,
      mentionedUserIds: [],
      metadata: null,
      checkinTargets: [{ commentId: 'c1', postId, groupId: group.id, groupName: 'G' }],
    })
    emitDomainEvent('event.rsvp', {
      postId: circleEvent.json().id,
      groupId: group.id,
      circleId: null,
      userId: member.id,
      response: 'yes',
    })
    // post.created / post.deleted lie about being whole-family: created is re-read from the DB.
    emitDomainEvent('post.created', {
      posts: [{ postId, groupId: group.id, groupName: 'G' }],
      authorId: author.id,
      authorName: 'A',
      content: 'x',
      type: 'UPDATE',
      milestoneTag: null,
      circleId: null,
    })
    // Deleting a circle post carries its circle on the event.
    await app.inject({ method: 'DELETE', url: `/api/posts/${postId}`, headers: authHeader(author) })

    // Control: a whole-family post still produces exactly its own delivery.
    const control = await post(author, { groupId: group.id, content: 'family' })
    await waitForRows(hook.id, 1)
    await settle()
    const rows = await deliveries(hook.id)
    expect(rows).toHaveLength(1)
    expect(rows[0].payload).toMatchObject({ data: { postId: control.json().id } })
  })

  it('delivers nothing for gift lists (hidden circle), on any event', async () => {
    const { author, member, group, hook } = await setup()
    const list = await post(author, {
      groupId: group.id,
      type: 'GIFT_LIST',
      typeData: { title: 'Xmas', participantUserIds: [member.id] },
    })
    expect(list.statusCode).toBe(200)
    const giftPostId = list.json().id
    await app.inject({
      method: 'PATCH',
      url: `/api/posts/${giftPostId}`,
      headers: authHeader(author),
      payload: { content: 'x' },
    })
    emitDomainEvent('post.created', {
      posts: [{ postId: giftPostId, groupId: group.id, groupName: 'G' }],
      authorId: author.id,
      authorName: 'A',
      content: null,
      type: 'UPDATE',
      milestoneTag: null,
      circleId: null,
    })
    emitDomainEvent('reaction.added', {
      targetKind: 'post',
      postId: giftPostId,
      commentId: null,
      groupId: group.id,
      groupName: 'G',
      targetAuthorId: author.id,
      targetContent: null,
      reactorId: member.id,
      reactorName: 'M',
      reactionType: 'LIKE',
    })
    emitDomainEvent('comment.created', {
      commentId: 'c',
      postId: giftPostId,
      postAuthorId: author.id,
      groupId: group.id,
      groupName: 'G',
      authorId: member.id,
      authorName: 'M',
      content: 'x',
      hasAttachment: false,
      parentId: null,
      mentionedUserIds: [],
      metadata: null,
    })
    emitDomainEvent('post.updated', {
      posts: [{ postId: giftPostId, groupId: group.id }],
      type: 'GIFT_LIST',
      circleId: null,
      actorId: author.id,
    })
    await app.inject({ method: 'DELETE', url: `/api/posts/${giftPostId}`, headers: authHeader(author) })
    const control = await post(author, { groupId: group.id, content: 'family' })
    await waitForRows(hook.id, 1)
    await settle()
    const rows = await deliveries(hook.id)
    expect(rows).toHaveLength(1)
    expect(rows[0].payload).toMatchObject({ data: { postId: control.json().id } })
  })

  it('skips an event whose post row cannot be found', async () => {
    const { author, group, hook } = await setup()
    emitDomainEvent('reaction.added', {
      targetKind: 'post',
      postId: 'gone',
      commentId: null,
      groupId: group.id,
      groupName: 'G',
      targetAuthorId: author.id,
      targetContent: null,
      reactorId: author.id,
      reactorName: 'A',
      reactionType: 'LIKE',
    })
    await settle()
    expect(await deliveries(hook.id)).toHaveLength(0)
  })
})

describe('admin routes', () => {
  let group: Awaited<ReturnType<typeof createGroup>>
  beforeEach(async () => {
    group = await createGroup()
    __setAllowLoopbackForTests(false)
  })
  afterEach(() => __setAllowLoopbackForTests(true))

  const url = 'http://192.168.1.50:8123/api/webhook/super-secret-id'

  async function create(over: Record<string, unknown> = {}) {
    return app.inject({
      method: 'POST',
      url: '/api/admin/webhooks',
      headers: authHeader(admin),
      payload: { groupId: group.id, url, events: ['post.created'], ...over },
    })
  }

  it('creates (secret once), lists host only, never leaks url or secret', async () => {
    const res = await create()
    expect(res.statusCode).toBe(201)
    const { webhook, secret } = res.json()
    expect(secret).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/)
    expect(webhook).toMatchObject({
      groupId: group.id,
      groupName: group.name,
      urlHost: '192.168.1.50:8123',
      events: ['post.created'],
      enabled: true,
      consecutiveFailures: 0,
      disabledReason: null,
      lastDelivery: null,
    })
    expect(JSON.stringify(webhook)).not.toContain('super-secret-id')

    const list = await app.inject({
      method: 'GET',
      url: `/api/admin/webhooks?groupId=${group.id}`,
      headers: authHeader(admin),
    })
    expect(list.json().items).toHaveLength(1)
    const text = list.body
    expect(text).not.toContain('super-secret-id')
    expect(text).not.toContain(secret)
    expect(text).not.toContain('"secret"')
    expect(text).not.toContain('"url"')

    const events = await app.inject({ method: 'GET', url: '/api/admin/webhooks/events', headers: authHeader(admin) })
    expect(events.json().items).toEqual([...WEBHOOK_EVENTS])
  })

  it('validates input', async () => {
    expect((await create({ events: ['nope'] })).json().code).toBe('unknownWebhookEvent')
    expect((await create({ events: ['webhook.test'] })).statusCode).toBe(400)
    expect((await create({ events: [] })).statusCode).toBe(400)
    expect((await create({ url: 'ftp://x.example/y' })).json().code).toBe('webhookUrlInvalid')
    expect((await create({ url: 'http://127.0.0.1/x' })).json().code).toBe('webhookUrlBlocked')
    expect((await create({ url: 'http://169.254.169.254/x' })).json().code).toBe('webhookUrlBlocked')
    expect((await create({ groupId: 'missing' })).statusCode).toBe(404)
    expect((await create({ url: 'http://not-resolvable.invalid/x' })).statusCode).toBe(201)
  })

  it('patch: events/enabled keep the secret, a URL change returns a new one, rotate returns another', async () => {
    const { webhook } = (await create()).json()
    const p1 = await app.inject({
      method: 'PATCH',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
      payload: { events: ['post.created', 'comment.created'], enabled: false },
    })
    expect(p1.json().secret).toBeUndefined()
    expect(p1.json().webhook).toMatchObject({ events: ['post.created', 'comment.created'], enabled: false })
    const before = await prisma.webhook.findUnique({ where: { id: webhook.id } })

    const p2 = await app.inject({
      method: 'PATCH',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
      payload: { url: 'http://192.168.1.51:8123/other' },
    })
    expect(p2.json().secret).toMatch(/^whsec_/)
    expect(p2.json().webhook.urlHost).toBe('192.168.1.51:8123')
    const after = await prisma.webhook.findUnique({ where: { id: webhook.id } })
    expect(after!.secret).toBe(p2.json().secret)
    expect(after!.secret).not.toBe(before!.secret)

    const rot = await app.inject({
      method: 'POST',
      url: `/api/admin/webhooks/${webhook.id}/rotate-secret`,
      headers: authHeader(admin),
    })
    expect(rot.json().secret).not.toBe(after!.secret)

    const blocked = await app.inject({
      method: 'PATCH',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
      payload: { url: 'http://[::1]/x' },
    })
    expect(blocked.json().code).toBe('webhookUrlBlocked')
  })

  it('test endpoint queues a webhook.test delivery, 409 when disabled; deliveries are listed newest first', async () => {
    const { webhook } = (await create()).json()
    const t = await app.inject({
      method: 'POST',
      url: `/api/admin/webhooks/${webhook.id}/test`,
      headers: authHeader(admin),
    })
    expect(t.statusCode).toBe(202)
    const list = await app.inject({
      method: 'GET',
      url: `/api/admin/webhooks/${webhook.id}/deliveries?take=10`,
      headers: authHeader(admin),
    })
    const body = list.json()
    expect(body.nextCursor).toBeNull()
    expect(body.items[0]).toMatchObject({
      deliveryId: t.json().deliveryId,
      event: 'webhook.test',
      attempt: 1,
      status: 'pending',
      willRetry: false,
      payload: { event: 'webhook.test', data: {} },
    })

    await prisma.webhook.update({ where: { id: webhook.id }, data: { enabled: false } })
    const t2 = await app.inject({
      method: 'POST',
      url: `/api/admin/webhooks/${webhook.id}/test`,
      headers: authHeader(admin),
    })
    expect(t2.statusCode).toBe(409)
    expect(t2.json().code).toBe('webhookDisabled')
  })

  it('lists willRetry only while a later attempt is still queued; a URL change drops queued events', async () => {
    const { webhook } = (await create()).json()
    const deliveryId = 'd-retry'
    const mk = (attempt: number, status: string, nextAttemptAt: Date | null) =>
      prisma.webhookDelivery.create({
        data: { webhookId: webhook.id, deliveryId, event: 'post.created', payload: {}, attempt, status, nextAttemptAt },
      })
    const next = new Date(Date.now() + 60_000)
    await mk(1, 'failed', null)
    await mk(2, 'pending', next)
    const list = async () =>
      (
        await app.inject({
          method: 'GET',
          url: `/api/admin/webhooks/${webhook.id}/deliveries?take=10`,
          headers: authHeader(admin),
        })
      ).json().items as Array<{ attempt: number; willRetry: boolean; nextAttemptAt: string | null }>
    let items = await list()
    expect(items.find((i) => i.attempt === 1)).toMatchObject({ willRetry: true, nextAttemptAt: next.toISOString() })

    await prisma.webhookDelivery.updateMany({
      where: { webhookId: webhook.id, attempt: 2 },
      data: { status: 'success' },
    })
    items = await list()
    expect(items.find((i) => i.attempt === 1)).toMatchObject({ willRetry: false, nextAttemptAt: null })

    await prisma.webhookDelivery.updateMany({
      where: { webhookId: webhook.id, attempt: 2 },
      data: { status: 'pending' },
    })
    // Saving with enabled:true on an already-enabled hook changes nothing else.
    await prisma.webhook.update({ where: { id: webhook.id }, data: { consecutiveFailures: 2 } })
    const same = await app.inject({
      method: 'PATCH',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
      payload: { enabled: true },
    })
    expect(same.json().webhook.consecutiveFailures).toBe(2)

    const moved = await app.inject({
      method: 'PATCH',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
      payload: { url: 'http://192.168.1.77:8123/other' },
    })
    expect(moved.statusCode).toBe(200)
    expect(await prisma.webhookDelivery.count({ where: { webhookId: webhook.id, status: 'pending' } })).toBe(0)
    expect(await prisma.webhookDelivery.count({ where: { webhookId: webhook.id, status: 'failed' } })).toBe(1)
  })

  it('delete removes the webhook and its deliveries; unknown ids 404', async () => {
    const { webhook } = (await create()).json()
    await enqueueWebhookDelivery(webhook.id, 'webhook.test', group.id, {})
    const del = await app.inject({
      method: 'DELETE',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
    })
    expect(del.statusCode).toBe(204)
    expect(await prisma.webhookDelivery.count({ where: { webhookId: webhook.id } })).toBe(0)
    const again = await app.inject({
      method: 'DELETE',
      url: `/api/admin/webhooks/${webhook.id}`,
      headers: authHeader(admin),
    })
    expect(again.statusCode).toBe(404)
    expect(again.json().code).toBe('webhookNotFound')
  })

  it('refuses members and admin API tokens on every route', async () => {
    const { webhook } = (await create()).json()
    const member = await createUser()
    const created = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(admin),
      payload: { name: 'script', adminAccess: true },
    })
    const pat = { authorization: `Bearer ${created.json().token}` }

    const routes: Array<[string, string, Record<string, unknown>?]> = [
      ['GET', '/api/admin/webhooks'],
      ['GET', '/api/admin/webhooks/events'],
      ['POST', '/api/admin/webhooks', { groupId: group.id, url, events: ['post.created'] }],
      ['PATCH', `/api/admin/webhooks/${webhook.id}`, { enabled: false }],
      ['POST', `/api/admin/webhooks/${webhook.id}/rotate-secret`],
      ['POST', `/api/admin/webhooks/${webhook.id}/test`],
      ['GET', `/api/admin/webhooks/${webhook.id}/deliveries`],
      ['DELETE', `/api/admin/webhooks/${webhook.id}`],
    ]
    for (const headers of [pat, authHeader(member)]) {
      for (const [method, path, payload] of routes) {
        const res = await app.inject({ method: method as 'GET', url: path, headers, payload })
        expect(res.statusCode, `${method} ${path}`).toBe(403)
      }
    }
    expect(await prisma.webhook.count({ where: { id: webhook.id } })).toBe(1)
  })
})
