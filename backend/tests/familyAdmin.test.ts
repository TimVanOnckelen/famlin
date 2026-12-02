import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildTestApp, createUser, authHeader, createGroup, addMember } from './helpers.js'
import { prisma } from '../src/db.js'

// Family admins (issue #514): GroupMember.role 'ADMIN' manages ONE family
// through /api/groups/:id/..., never another, and never with an API token.

let app: FastifyInstance
let serverAdmin: Awaited<ReturnType<typeof createUser>>
let famAdmin: Awaited<ReturnType<typeof createUser>>
let otherAdmin: Awaited<ReturnType<typeof createUser>>
let member: Awaited<ReturnType<typeof createUser>>
let groupA: Awaited<ReturnType<typeof createGroup>>
let groupB: Awaited<ReturnType<typeof createGroup>>

const call = (
  user: Parameters<typeof authHeader>[0],
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  url: string,
  payload?: object
) => app.inject({ method, url, headers: authHeader(user), payload })

beforeAll(async () => {
  app = await buildTestApp()
  serverAdmin = await createUser({ isAdmin: true, name: 'Server Admin' })
  famAdmin = await createUser({ name: 'Family Admin' })
  otherAdmin = await createUser({ name: 'Other Family Admin' })
  member = await createUser({ name: 'Plain Member' })
  groupA = await createGroup({ name: 'Family A' })
  groupB = await createGroup({ name: 'Family B' })
  await addMember(groupA.id, famAdmin.id)
  await addMember(groupA.id, otherAdmin.id)
  await addMember(groupA.id, member.id)
  await addMember(groupB.id, otherAdmin.id)
  await prisma.groupMember.updateMany({
    where: { userId: { in: [famAdmin.id, otherAdmin.id] } },
    data: { role: 'ADMIN' },
  })
})

afterAll(async () => {
  await app.close()
})

describe('authorization', () => {
  it('rejects a plain member', async () => {
    const res = await call(member, 'GET', `/api/groups/${groupA.id}/settings`)
    expect(res.statusCode).toBe(403)
    expect((await call(member, 'GET', `/api/groups/${groupA.id}/invites`)).statusCode).toBe(403)
  })

  it('does not let a family admin manage another family', async () => {
    const res = await call(famAdmin, 'PATCH', `/api/groups/${groupB.id}`, { name: 'Hijacked' })
    expect(res.statusCode).toBe(403)
    expect((await prisma.group.findUniqueOrThrow({ where: { id: groupB.id } })).name).toBe('Family B')
  })

  it('rejects an API token, even a server admin with admin access', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(serverAdmin),
      payload: { name: 'script', adminAccess: true },
    })
    const pat = created.json().token as string
    const res = await app.inject({
      method: 'GET',
      url: `/api/groups/${groupA.id}/settings`,
      headers: { authorization: `Bearer ${pat}` },
    })
    expect(res.statusCode).toBe(403)
  })
})

describe('settings', () => {
  it('reads and updates settings, returning the raw allowedPostTypes', async () => {
    const res = await call(famAdmin, 'GET', `/api/groups/${groupA.id}/settings`)
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ id: groupA.id, name: 'Family A', allowedPostTypes: [], chitchatEnabled: false })
    expect(res.json().postTypes).toContain('UPDATE')

    const patched = await call(famAdmin, 'PATCH', `/api/groups/${groupA.id}`, {
      name: 'Family A+',
      chitchatEnabled: true,
      allowedPostTypes: ['UPDATE'],
    })
    expect(patched.statusCode).toBe(200)
    expect(patched.json()).toMatchObject({ name: 'Family A+', chitchatEnabled: true, allowedPostTypes: ['UPDATE'] })
    // Turning chat on creates the family's conversation, exactly once.
    await call(famAdmin, 'PATCH', `/api/groups/${groupA.id}`, { chitchatEnabled: true })
    expect(await prisma.chatConversation.count({ where: { kind: 'FAMILY', groupId: groupA.id } })).toBe(1)

    const bad = await call(famAdmin, 'PATCH', `/api/groups/${groupA.id}`, { allowedPostTypes: ['NOPE'] })
    expect(bad.statusCode).toBe(400)
  })

  it('lets a server admin manage any family', async () => {
    expect((await call(serverAdmin, 'GET', `/api/groups/${groupB.id}/settings`)).statusCode).toBe(200)
  })
})

describe('roles and member removal', () => {
  it('lets a server admin appoint and a family admin demote', async () => {
    const appoint = await call(serverAdmin, 'PUT', `/api/admin/groups/${groupA.id}/members/${member.id}/role`, {
      role: 'ADMIN',
    })
    expect(appoint.json()).toEqual({ userId: member.id, role: 'ADMIN' })
    const demote = await call(famAdmin, 'PUT', `/api/groups/${groupA.id}/members/${member.id}/role`, { role: 'MEMBER' })
    expect(demote.json()).toEqual({ userId: member.id, role: 'MEMBER' })

    const missing = await call(famAdmin, 'PUT', `/api/groups/${groupA.id}/members/${serverAdmin.id}/role`, {
      role: 'ADMIN',
    })
    expect(missing.statusCode).toBe(404)
  })

  it('shows roles to members', async () => {
    const mine = await call(famAdmin, 'GET', '/api/groups')
    expect(mine.json()[0].myRole).toBe('ADMIN')
    const members = await call(member, 'GET', `/api/groups/${groupA.id}/members`)
    expect(members.json().find((m: { id: string }) => m.id === famAdmin.id).role).toBe('ADMIN')
  })

  it('stops a family admin removing admins, but removes members with the circle cascade', async () => {
    const other = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/members/${otherAdmin.id}`)
    expect(other.statusCode).toBe(403)

    await addMember(groupA.id, serverAdmin.id)
    const server = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/members/${serverAdmin.id}`)
    expect(server.statusCode).toBe(403)

    const circle = await prisma.circle.create({
      data: { groupId: groupA.id, name: 'Cousins', members: { create: [{ userId: member.id }] } },
    })
    const ok = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/members/${member.id}`)
    expect(ok.json()).toEqual({ success: true })
    expect(await prisma.circleMember.count({ where: { circleId: circle.id } })).toBe(0)

    // A server admin may remove a family admin.
    const res = await call(serverAdmin, 'DELETE', `/api/groups/${groupA.id}/members/${otherAdmin.id}`)
    expect(res.statusCode).toBe(200)
    await addMember(groupA.id, member.id)
  })
})

describe('invites', () => {
  it('creates, lists with creator, and revokes only within the family', async () => {
    const created = await call(famAdmin, 'POST', `/api/groups/${groupA.id}/invites`, { expiresInDays: 7 })
    expect(created.statusCode).toBe(200)
    expect(created.json().link).toContain('/invite/')

    const list = await call(famAdmin, 'GET', `/api/groups/${groupA.id}/invites`)
    expect(list.json()[0].createdBy).toEqual({ id: famAdmin.id, name: 'Family Admin' })

    const foreign = await call(serverAdmin, 'POST', `/api/admin/groups/${groupB.id}/invites`, {})
    const wrongGroup = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/invites/${foreign.json().id}`)
    expect(wrongGroup.statusCode).toBe(404)

    const revoked = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/invites/${created.json().id}`)
    expect(revoked.json()).toEqual({ success: true })
  })
})

describe('circles', () => {
  it('manages circles of its own family only', async () => {
    const created = await call(famAdmin, 'POST', `/api/groups/${groupA.id}/circles`, {
      name: 'Grandparents',
      userIds: [member.id],
    })
    expect(created.statusCode).toBe(200)
    const circleId = created.json().id as string
    expect(created.json().memberCount).toBe(1)

    const list = await call(famAdmin, 'GET', `/api/groups/${groupA.id}/circles`)
    const listed = list.json().find((c: { id: string }) => c.id === circleId)
    expect(listed.members[0]).toMatchObject({ id: member.id, hasPassword: false })
    expect(listed.members[0]).not.toHaveProperty('pushOnNewPost')

    // Addressed through the wrong family, the circle does not exist.
    expect(
      (await call(famAdmin, 'PATCH', `/api/groups/${groupB.id}/circles/${circleId}`, { name: 'x' })).statusCode
    ).toBe(403)
    const viaB = await call(serverAdmin, 'PATCH', `/api/groups/${groupB.id}/circles/${circleId}`, { name: 'x' })
    expect(viaB.statusCode).toBe(404)

    expect(
      (await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/circles/${circleId}/members/${member.id}`)).statusCode
    ).toBe(200)
    const add = await call(famAdmin, 'POST', `/api/groups/${groupA.id}/circles/${circleId}/members`, {
      userId: member.id,
    })
    expect(add.statusCode).toBe(200)

    await prisma.post.create({ data: { groupId: groupA.id, authorId: member.id, circleId, content: 'secret' } })
    const blocked = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/circles/${circleId}`)
    expect(blocked.statusCode).toBe(409)
    expect(blocked.json()).toMatchObject({ postCount: 1, wikiPageCount: 0 })
    const gone = await call(famAdmin, 'DELETE', `/api/groups/${groupA.id}/circles/${circleId}?deleteContent=true`)
    expect(gone.json()).toMatchObject({ success: true, deletedPostCount: 1 })
  })
})
