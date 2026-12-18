import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { emitDomainEvent, onDomainEvent } from '../src/events.js'
import sharp from 'sharp'
import {
  buildTestApp,
  createUser,
  createGroupWithMember,
  addMember,
  authHeader,
  waitForUploadReady,
} from './helpers.js'

// Regression tests for the domain-event seam: routes emit facts, the
// notifications subscriber (src/subscribers/notifications.ts) turns them into
// Notification rows. These pin the promise every subscriber relies on — a
// throwing handler never fails the emitting request — and that the
// event->notification wiring produces the same rows the routes used to
// produce directly.
describe('domain events', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('a throwing handler does not break emit or the other handlers', async () => {
    let ran = false
    onDomainEvent('reaction.added', () => {
      throw new Error('boom')
    })
    onDomainEvent('reaction.added', () => {
      ran = true
    })

    expect(() =>
      emitDomainEvent('reaction.added', {
        targetKind: 'post',
        postId: 'p1',
        commentId: null,
        groupId: 'g1',
        groupName: 'G',
        targetAuthorId: 'u1',
        targetContent: null,
        reactorId: 'u2',
        reactorName: 'U2',
        reactionType: 'LIKE',
      })
    ).not.toThrow()

    await vi.waitFor(() => expect(ran).toBe(true))
  })

  it('creating a post notifies the other group members (and not the author)', async () => {
    const author = await createUser()
    const other = await createUser()
    const group = await createGroupWithMember(author)
    await addMember(group.id, other.id)

    const res = await app.inject({
      method: 'POST',
      url: '/api/posts',
      headers: authHeader(author),
      payload: { groupId: group.id, content: 'hello family' },
    })
    expect(res.statusCode).toBe(200)

    // The subscriber runs detached from the request — wait for its effect.
    await vi.waitFor(async () => {
      const rows = await prisma.notification.findMany({ where: { userId: other.id } })
      expect(rows).toHaveLength(1)
      expect(rows[0].type).toBe('new_post')
      expect(rows[0].relatedPostId).toBe(res.json().id)
    })

    const authorRows = await prisma.notification.findMany({ where: { userId: author.id } })
    expect(authorRows).toHaveLength(0)
  })

  it('a mentioned member gets a mention notification instead of new_comment, and non-members are dropped', async () => {
    const author = await createUser()
    const commenter = await createUser()
    const outsider = await createUser()
    const group = await createGroupWithMember(author)
    await addMember(group.id, commenter.id)

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/posts',
      headers: authHeader(author),
      payload: { groupId: group.id, content: 'post' },
    })
    const postId = postRes.json().id

    const res = await app.inject({
      method: 'POST',
      url: `/api/posts/${postId}/comments`,
      headers: authHeader(commenter),
      // The outsider id must be re-validated against current group
      // membership by the subscriber and dropped.
      payload: { content: 'hi @author', mentionedUserIds: [author.id, outsider.id] },
    })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(async () => {
      const rows = await prisma.notification.findMany({ where: { userId: author.id, relatedPostId: postId } })
      // Exactly one: the mention replaces the generic new_comment so the
      // author isn't double-notified.
      expect(rows).toHaveLength(1)
      expect(rows[0].type).toBe('mention')
    })

    const outsiderRows = await prisma.notification.findMany({ where: { userId: outsider.id } })
    expect(outsiderRows).toHaveLength(0)
  })

  it('a reaction notifies the target author', async () => {
    const author = await createUser()
    const reactor = await createUser()
    const group = await createGroupWithMember(author)
    await addMember(group.id, reactor.id)

    const postRes = await app.inject({
      method: 'POST',
      url: '/api/posts',
      headers: authHeader(author),
      payload: { groupId: group.id, content: 'react to me' },
    })
    const postId = postRes.json().id

    const res = await app.inject({
      method: 'POST',
      url: `/api/posts/${postId}/like`,
      headers: authHeader(reactor),
      payload: { type: 'LOVE' },
    })
    expect(res.statusCode).toBe(200)

    await vi.waitFor(async () => {
      const rows = await prisma.notification.findMany({ where: { userId: author.id, type: 'new_like_post' } })
      expect(rows).toHaveLength(1)
    })
  })

  // The facts other consumers (outbound webhooks, issue #500) rely on: what
  // the routes emit, with the audience captured at emission time.
  describe('webhook-facing events', () => {
    function capture<K extends Parameters<typeof onDomainEvent>[0]>(event: K) {
      const seen: unknown[] = []
      onDomainEvent(event, (payload) => {
        seen.push(payload)
      })
      return seen
    }

    it('post.updated and post.deleted carry the rows, type and circle; cross-post author edits cover every sibling', async () => {
      const updated = capture('post.updated')
      const deleted = capture('post.deleted')
      const author = await createUser()
      const group = await createGroupWithMember(author)
      const other = await createGroupWithMember(author)

      const single = (
        await app.inject({
          method: 'POST',
          url: '/api/posts',
          headers: authHeader(author),
          payload: { groupId: group.id, content: 'one', type: 'MILESTONE' },
        })
      ).json()
      await app.inject({
        method: 'PATCH',
        url: `/api/posts/${single.id}`,
        headers: authHeader(author),
        payload: { content: 'one!' },
      })
      await vi.waitFor(() =>
        expect(updated).toContainEqual({
          posts: [{ postId: single.id, groupId: group.id }],
          type: 'MILESTONE',
          circleId: null,
          actorId: author.id,
        })
      )

      await app.inject({ method: 'DELETE', url: `/api/posts/${single.id}`, headers: authHeader(author) })
      await vi.waitFor(() =>
        expect(deleted).toContainEqual({
          posts: [{ postId: single.id, groupId: group.id }],
          type: 'MILESTONE',
          circleId: null,
          actorId: author.id,
        })
      )

      await app.inject({
        method: 'POST',
        url: '/api/posts',
        headers: authHeader(author),
        payload: { groupIds: [group.id, other.id], content: 'both' },
      })
      const siblings = await prisma.post.findMany({ where: { authorId: author.id, content: 'both' } })
      await app.inject({
        method: 'PATCH',
        url: `/api/posts/${siblings[0].id}`,
        headers: authHeader(author),
        payload: { content: 'both!' },
      })
      await app.inject({ method: 'DELETE', url: `/api/posts/${siblings[0].id}`, headers: authHeader(author) })
      const expectedPosts = expect.arrayContaining(siblings.map((p) => ({ postId: p.id, groupId: p.groupId })))
      await vi.waitFor(() => {
        expect(updated).toContainEqual(expect.objectContaining({ posts: expectedPosts, actorId: author.id }))
        expect(deleted).toContainEqual(expect.objectContaining({ posts: expectedPosts, actorId: author.id }))
      })
    })

    it('event.rsvp carries the answer, or null when it is cleared', async () => {
      const rsvps = capture('event.rsvp')
      const author = await createUser()
      const member = await createUser()
      const group = await createGroupWithMember(author)
      await addMember(group.id, member.id)
      const event = (
        await app.inject({
          method: 'POST',
          url: '/api/posts',
          headers: authHeader(author),
          payload: {
            groupId: group.id,
            content: 'Lunch',
            type: 'EVENT',
            typeData: { startsAt: '2030-06-02T12:00:00Z' },
          },
        })
      ).json()
      const answer = (value: string) =>
        app.inject({
          method: 'POST',
          url: `/api/posts/${event.id}/interactions`,
          headers: authHeader(member),
          payload: { key: 'rsvp', value },
        })
      await answer('yes')
      await answer('yes')
      await vi.waitFor(() => {
        const base = { postId: event.id, groupId: group.id, circleId: null, userId: member.id }
        expect(rsvps).toContainEqual({ ...base, response: 'yes' })
        expect(rsvps).toContainEqual({ ...base, response: null })
      })
    })

    it('member.joined fires for admin add-member and invite accept, once per new membership', async () => {
      const joined = capture('member.joined')
      const admin = await createUser({ isAdmin: true })
      const group = await createGroupWithMember(admin)
      const added = await createUser()
      const invited = await createUser()

      await app.inject({
        method: 'POST',
        url: `/api/admin/groups/${group.id}/members`,
        headers: authHeader(admin),
        payload: { userId: added.id },
      })
      const invite = await prisma.invite.create({
        data: { token: `tok-${Date.now()}`, groupId: group.id, createdById: admin.id },
      })
      await app.inject({ method: 'POST', url: `/api/invites/${invite.token}/accept`, headers: authHeader(invited) })
      await app.inject({ method: 'POST', url: `/api/invites/${invite.token}/accept`, headers: authHeader(invited) })

      await vi.waitFor(() => {
        expect(joined).toContainEqual({ groupId: group.id, userId: added.id })
        expect(joined).toContainEqual({ groupId: group.id, userId: invited.id })
      })
      expect(joined.filter((j) => (j as { userId: string }).userId === invited.id)).toHaveLength(1)
    })

    it('story.created carries one entry per story and the circle', async () => {
      const created = capture('story.created')
      const author = await createUser()
      const group = await createGroupWithMember(author)
      const image = await sharp({ create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } } })
        .jpeg()
        .toBuffer()
      const boundary = '----FamlinEventsBoundary'
      const body = Buffer.concat([
        Buffer.from(
          `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="s.jpg"\r\nContent-Type: image/jpeg\r\n\r\n`
        ),
        image,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ])
      const up = await app.inject({
        method: 'POST',
        url: '/api/uploads',
        headers: { ...authHeader(author), 'content-type': `multipart/form-data; boundary=${boundary}` },
        payload: body,
      })
      const imageUrl: string = up.json().urls[0]
      await waitForUploadReady(app, imageUrl, author)
      const story = await app.inject({
        method: 'POST',
        url: '/api/stories',
        headers: authHeader(author),
        payload: { imageUrl, groupId: group.id },
      })
      expect(story.statusCode).toBe(200)
      await vi.waitFor(() =>
        expect(created).toContainEqual(
          expect.objectContaining({
            stories: [{ storyId: story.json().id, groupId: group.id, groupName: group.name }],
            authorId: author.id,
            circleId: null,
          })
        )
      )
    })
  })
})
