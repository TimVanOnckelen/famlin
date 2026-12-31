import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildApp } from '../app.js'
import { prisma } from '../db.js'
import { createUserToken } from '../plugins/auth.js'

// Developer personal access tokens: creation (session-only), use as a bearer
// credential with the normal group-membership authorization, and revocation.

const runId = `${Date.now()}`
const groupId = `test-pat-group-${runId}`
const otherGroupId = `test-pat-other-group-${runId}`

let app: FastifyInstance
let member: { id: string; email: string; name: string; tokenVersion: number }
let outsider: { id: string; email: string; name: string; tokenVersion: number }
let sessionToken: string
let outsiderSessionToken: string

async function createPat(session: string, payload: Record<string, unknown> = { name: 'test token' }) {
  return app.inject({
    method: 'POST',
    url: '/api/api-tokens',
    headers: { authorization: `Bearer ${session}` },
    payload,
  })
}

beforeAll(async () => {
  app = await buildApp()

  await prisma.group.createMany({
    data: [
      { id: groupId, name: 'PAT Test Group' },
      { id: otherGroupId, name: 'PAT Other Group' },
    ],
  })

  member = await prisma.user.create({
    data: { email: `pat-member-${runId}@test.local`, name: 'PAT Member' },
  })
  outsider = await prisma.user.create({
    data: { email: `pat-outsider-${runId}@test.local`, name: 'PAT Outsider' },
  })

  await prisma.groupMember.create({ data: { groupId, userId: member.id } })
  await prisma.groupMember.create({ data: { groupId: otherGroupId, userId: outsider.id } })

  sessionToken = await createUserToken({
    id: member.id,
    email: member.email,
    name: member.name,
    isAdmin: false,
    tokenVersion: member.tokenVersion,
  })
  outsiderSessionToken = await createUserToken({
    id: outsider.id,
    email: outsider.email,
    name: outsider.name,
    isAdmin: false,
    tokenVersion: outsider.tokenVersion,
  })
})

afterAll(async () => {
  await prisma.group.deleteMany({ where: { id: { in: [groupId, otherGroupId] } } })
  await prisma.user.deleteMany({ where: { id: { in: [member.id, outsider.id] } } })
  await app.close()
  await prisma.$disconnect()
})

describe('creating API tokens', () => {
  it('returns the plaintext secret exactly once and never stores it', async () => {
    const res = await createPat(sessionToken)
    expect(res.statusCode).toBe(201)

    const body = res.json()
    expect(body.token).toMatch(/^famlin_pat_/)
    expect(body.tokenPreview).toBe(body.token.replace('famlin_pat_', '').slice(0, 8))

    // Neither the list response nor the DB row contains the secret.
    const list = await app.inject({
      method: 'GET',
      url: '/api/api-tokens',
      headers: { authorization: `Bearer ${sessionToken}` },
    })
    expect(JSON.stringify(list.json())).not.toContain(body.token)

    const row = await prisma.apiToken.findUnique({ where: { id: body.id } })
    expect(row?.tokenHash).not.toBe(body.token)
  })

  it('rejects creation authenticated with another API token', async () => {
    const created = await createPat(sessionToken, { name: 'bootstrap' })
    const pat = created.json().token as string

    const res = await createPat(pat, { name: 'escalation attempt' })
    expect(res.statusCode).toBe(403)
  })
})

describe('using API tokens', () => {
  it('authenticates like the owning user, including group scoping', async () => {
    const created = await createPat(sessionToken)
    const pat = created.json().token as string

    const me = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${pat}` },
    })
    expect(me.statusCode).toBe(200)
    expect(me.json().id).toBe(member.id)

    const ownGroup = await app.inject({
      method: 'GET',
      url: `/api/posts?groupId=${groupId}`,
      headers: { authorization: `Bearer ${pat}` },
    })
    expect(ownGroup.statusCode).toBe(200)

    const foreignGroup = await app.inject({
      method: 'GET',
      url: `/api/posts?groupId=${otherGroupId}`,
      headers: { authorization: `Bearer ${pat}` },
    })
    expect(foreignGroup.statusCode).toBe(403)
  })

  it('rejects an unknown or expired token', async () => {
    const unknown = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: 'Bearer famlin_pat_definitely-not-a-real-token' },
    })
    expect(unknown.statusCode).toBe(401)

    const created = await createPat(sessionToken, { name: 'expiring', expiresInDays: 1 })
    const { id, token } = created.json()
    await prisma.apiToken.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } })

    const expired = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(expired.statusCode).toBe(401)
  })
})

describe('revoking API tokens', () => {
  it('stops the token working immediately', async () => {
    const created = await createPat(sessionToken, { name: 'to revoke' })
    const { id, token } = created.json()

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/api-tokens/${id}`,
      headers: { authorization: `Bearer ${sessionToken}` },
    })
    expect(del.statusCode).toBe(200)

    const after = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(after.statusCode).toBe(401)
  })

  it("404s on another user's token without revoking it", async () => {
    const created = await createPat(sessionToken, { name: 'not yours' })
    const { id, token } = created.json()

    const del = await app.inject({
      method: 'DELETE',
      url: `/api/api-tokens/${id}`,
      headers: { authorization: `Bearer ${outsiderSessionToken}` },
    })
    expect(del.statusCode).toBe(404)

    const stillWorks = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    })
    expect(stillWorks.statusCode).toBe(200)
  })
})

describe('admin access', () => {
  let admin: { id: string; email: string; name: string; tokenVersion: number }
  let adminSession: string

  beforeAll(async () => {
    admin = await prisma.user.create({
      data: { email: `pat-admin-${runId}@test.local`, name: 'PAT Admin', isAdmin: true },
    })
    adminSession = await createUserToken({
      id: admin.id,
      email: admin.email,
      name: admin.name,
      isAdmin: true,
      tokenVersion: admin.tokenVersion,
    })
  })

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { id: admin.id } })
  })

  const adminSettings = (token: string) =>
    app.inject({ method: 'GET', url: '/api/admin/settings', headers: { authorization: `Bearer ${token}` } })

  it("gives an admin's token no admin rights unless it was created with them", async () => {
    const plain = await createPat(adminSession, { name: 'photo frame' })
    expect(plain.statusCode).toBe(201)
    expect(plain.json().adminAccess).toBe(false)
    expect((await adminSettings(plain.json().token)).statusCode).toBe(403)

    // Still a working member token.
    const me = await app.inject({
      method: 'GET',
      url: '/api/groups',
      headers: { authorization: `Bearer ${plain.json().token}` },
    })
    expect(me.statusCode).toBe(200)

    const scoped = await createPat(adminSession, { name: 'backup script', adminAccess: true })
    expect(scoped.statusCode).toBe(201)
    expect(scoped.json().adminAccess).toBe(true)
    expect((await adminSettings(scoped.json().token)).statusCode).toBe(200)
  })

  it('refuses admin access to a non-admin, and lists the flag', async () => {
    const res = await createPat(sessionToken, { name: 'wishful', adminAccess: true })
    expect(res.statusCode).toBe(403)

    const list = await app.inject({
      method: 'GET',
      url: '/api/api-tokens',
      headers: { authorization: `Bearer ${adminSession}` },
    })
    const byName = Object.fromEntries(
      (list.json().items as { name: string; adminAccess: boolean }[]).map((t) => [t.name, t.adminAccess])
    )
    expect(byName).toMatchObject({ 'photo frame': false, 'backup script': true })
  })

  it('loses admin rights when its owner is demoted', async () => {
    const scoped = await createPat(adminSession, { name: 'demoted', adminAccess: true })
    await prisma.user.update({ where: { id: admin.id }, data: { isAdmin: false } })
    try {
      expect((await adminSettings(scoped.json().token)).statusCode).toBe(403)
    } finally {
      await prisma.user.update({ where: { id: admin.id }, data: { isAdmin: true } })
    }
  })
})

describe('read-only tokens', () => {
  it('can read but is refused every mutating request', async () => {
    const created = await createPat(sessionToken, { name: 'reader', readOnly: true })
    expect(created.json().readOnly).toBe(true)
    const headers = { authorization: `Bearer ${created.json().token}` }

    const feed = await app.inject({ method: 'GET', url: `/api/posts?groupId=${groupId}`, headers })
    expect(feed.statusCode).toBe(200)

    const post = await prisma.post.create({ data: { authorId: member.id, groupId, content: 'untouched' } })
    const attempts = [
      { method: 'POST' as const, url: '/api/posts', payload: { groupId, content: 'nope' } },
      { method: 'POST' as const, url: `/api/posts/${post.id}/comments`, payload: { content: 'nope' } },
      { method: 'POST' as const, url: `/api/posts/${post.id}/like`, payload: {} },
      { method: 'PATCH' as const, url: `/api/posts/${post.id}`, payload: { content: 'nope' } },
      { method: 'PATCH' as const, url: '/api/auth/me', payload: { name: 'nope' } },
      { method: 'DELETE' as const, url: `/api/posts/${post.id}` },
    ]
    for (const attempt of attempts) {
      const res = await app.inject({ ...attempt, headers })
      expect(res.statusCode, `${attempt.method} ${attempt.url}`).toBe(403)
      expect(res.json().code).toBe('readOnlyToken')
    }
    expect((await prisma.post.findUniqueOrThrow({ where: { id: post.id } })).content).toBe('untouched')
  })

  it('is off by default', async () => {
    expect((await createPat(sessionToken)).json()).toMatchObject({ readOnly: false, publicName: null })
  })
})

describe('the "via" label', () => {
  const call = (token: string, method: 'GET' | 'POST', url: string, payload?: Record<string, unknown>) =>
    app.inject({ method, url, headers: { authorization: `Bearer ${token}` }, payload })

  it('marks posts and comments made with a token, and nothing a session makes', async () => {
    const named = (await createPat(sessionToken, { name: 'secret nickname', publicName: ' Family assistant ' })).json()
    const unnamed = (await createPat(sessionToken, { name: 'secret nickname' })).json()

    const post = await call(named.token, 'POST', '/api/posts', { groupId, content: 'hi' })
    expect(post.json().via).toEqual({ name: 'Family assistant' })
    const generic = await call(unnamed.token, 'POST', '/api/posts', { groupId, content: 'hi' })
    expect(generic.json().via).toEqual({ name: null })
    const own = await call(sessionToken, 'POST', '/api/posts', { groupId, content: 'hi' })
    expect(own.json().via).toBeNull()

    const commentsUrl = `/api/posts/${own.json().id}/comments`
    expect((await call(named.token, 'POST', commentsUrl, { content: 'yo' })).json().via).toEqual({
      name: 'Family assistant',
    })
    expect((await call(sessionToken, 'POST', commentsUrl, { content: 'yo' })).json().via).toBeNull()

    // The label outlives the token, and the private token name never shows.
    await prisma.apiToken.deleteMany({ where: { id: named.id } })
    const read = await call(sessionToken, 'GET', `/api/posts/${post.json().id}`)
    expect(read.json().via).toEqual({ name: 'Family assistant' })
    expect(read.json()).not.toHaveProperty('viaIntegration')
    const thread = await call(sessionToken, 'GET', commentsUrl)
    expect(thread.json().map((c: { via: unknown }) => c.via)).toEqual([{ name: 'Family assistant' }, null])
    expect(read.body + thread.body).not.toContain('secret nickname')
  })

  it('marks every copy of a cross-post and the comments post types create', async () => {
    await prisma.groupMember.create({ data: { groupId: otherGroupId, userId: member.id } })
    try {
      const { token } = (await createPat(sessionToken, { name: 't', publicName: 'Bot' })).json()
      const trip = await call(token, 'POST', '/api/posts', {
        groupIds: [groupId, otherGroupId],
        type: 'TRIP',
        typeData: { title: 'Ghent', startDate: '2026-01-01' },
      })
      expect(trip.statusCode).toBe(200)
      const copies = await prisma.post.findMany({ where: { authorId: member.id, type: 'TRIP' } })
      expect(copies.map((c) => c.viaIntegrationName)).toEqual(['Bot', 'Bot'])

      const checkin = await call(token, 'POST', `/api/posts/${trip.json().id}/interactions`, {
        key: 'checkin',
        value: { place: 'Korenmarkt' },
      })
      expect(checkin.statusCode).toBe(200)
      const comments = await prisma.comment.findMany({ where: { postId: { in: copies.map((c) => c.id) } } })
      expect(comments.map((c) => c.viaIntegrationName)).toEqual(['Bot', 'Bot'])
    } finally {
      await prisma.groupMember.deleteMany({ where: { groupId: otherGroupId, userId: member.id } })
    }
  })
})
