import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { buildTestApp, createUser, createGroupWithMember, authHeader } from './helpers.js'

// POST /api/posts `idempotencyKey` (server feature `postIdempotency`): the
// mobile outbox retries a post whose response it never received, and must
// not create it twice.
describe('post idempotency key', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  const create = (user: Parameters<typeof authHeader>[0], payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url: '/api/posts', headers: authHeader(user), payload })

  it('returns the same post for a repeated key and never serializes the key', async () => {
    const author = await createUser()
    const group = await createGroupWithMember(author)
    const payload = { groupId: group.id, content: 'once only', idempotencyKey: 'outbox-key-123456' }

    const first = await create(author, payload)
    const second = await create(author, payload)

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    expect(second.json().id).toBe(first.json().id)
    expect(first.json()).not.toHaveProperty('idempotencyKey')
    expect(await prisma.post.count({ where: { content: 'once only' } })).toBe(1)
  })

  it('collapses concurrent creates with the same key into one post', async () => {
    const author = await createUser()
    const group = await createGroupWithMember(author)
    const payload = { groupId: group.id, content: 'racing', idempotencyKey: 'outbox-race-123456' }

    const results = await Promise.all([create(author, payload), create(author, payload), create(author, payload)])

    expect(results.map((res) => res.statusCode)).toEqual([200, 200, 200])
    expect(new Set(results.map((res) => res.json().id)).size).toBe(1)
    expect(await prisma.post.count({ where: { content: 'racing' } })).toBe(1)
  })

  it('returns the whole cross-post for a repeated key', async () => {
    const author = await createUser()
    const groupA = await createGroupWithMember(author)
    const groupB = await createGroupWithMember(author)
    const payload = { groupIds: [groupA.id, groupB.id], content: 'both, once', idempotencyKey: 'outbox-cross-1234' }

    const first = await create(author, payload)
    const second = await create(author, payload)

    expect(second.json().id).toBe(first.json().id)
    expect(second.json().sharedWithGroups).toHaveLength(2)
    expect(await prisma.post.count({ where: { content: 'both, once' } })).toBe(2)
  })

  it('scopes keys per author and still creates posts without one', async () => {
    const alice = await createUser()
    const bob = await createUser()
    const group = await createGroupWithMember(alice)
    const bobGroup = await createGroupWithMember(bob)
    const key = 'shared-key-123456'

    const a = await create(alice, { groupId: group.id, content: 'alice', idempotencyKey: key })
    const b = await create(bob, { groupId: bobGroup.id, content: 'bob', idempotencyKey: key })
    expect(b.json().id).not.toBe(a.json().id)

    await create(alice, { groupId: group.id, content: 'no key' })
    await create(alice, { groupId: group.id, content: 'no key' })
    expect(await prisma.post.count({ where: { content: 'no key' } })).toBe(2)
  })

  it('checks membership before looking up a key', async () => {
    const author = await createUser()
    const stranger = await createUser()
    const group = await createGroupWithMember(author)
    const key = 'member-only-123456'
    await create(author, { groupId: group.id, content: 'private', idempotencyKey: key })

    const res = await create(stranger, { groupId: group.id, content: 'private', idempotencyKey: key })
    expect(res.statusCode).toBe(403)
  })

  it('rejects a malformed key', async () => {
    const author = await createUser()
    const group = await createGroupWithMember(author)
    const res = await create(author, { groupId: group.id, content: 'bad', idempotencyKey: 'no spaces allowed!' })
    expect(res.statusCode).toBe(400)
  })
})
