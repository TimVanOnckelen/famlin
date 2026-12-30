import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { searchExcerpt } from '../src/services/postSearch.js'
import { buildTestApp, createUser, authHeader, createGroup, addMember, createPost, createComment } from './helpers.js'

describe('GET /api/posts/search', () => {
  let app: FastifyInstance
  let alice: Awaited<ReturnType<typeof createUser>>
  let bob: Awaited<ReturnType<typeof createUser>>
  let family: Awaited<ReturnType<typeof createGroup>>
  let inLaws: Awaited<ReturnType<typeof createGroup>>
  let other: Awaited<ReturnType<typeof createGroup>>

  async function search(user: typeof alice, query: string) {
    const res = await app.inject({ method: 'GET', url: `/api/posts/search?${query}`, headers: authHeader(user) })
    return { status: res.statusCode, body: res.json() }
  }

  beforeAll(async () => {
    app = await buildTestApp()
    alice = await createUser({ name: 'Alice' })
    bob = await createUser({ name: 'Bob' })
    family = await createGroup({ name: 'Family' })
    inLaws = await createGroup({ name: 'In-laws' })
    other = await createGroup({ name: 'Other' })
    await addMember(family.id, alice.id)
    await addMember(inLaws.id, alice.id)
    await addMember(family.id, bob.id)
    await addMember(other.id, bob.id)
  })

  afterAll(async () => {
    await app.close()
  })

  it('searches every family the caller belongs to when no family is given', async () => {
    await createPost({ groupId: family.id, authorId: alice.id, content: 'Pancake breakfast' })
    await createPost({ groupId: inLaws.id, authorId: alice.id, content: 'PANCAKE dinner' })
    await createPost({ groupId: other.id, authorId: bob.id, content: 'Pancake secret of another family' })

    const { status, body } = await search(alice, 'q=pancake')
    expect(status).toBe(200)
    expect(body.items.map((p: { content: string }) => p.content).sort()).toEqual([
      'PANCAKE dinner',
      'Pancake breakfast',
    ])
  })

  it('narrows to groupIds and refuses a family the caller is not in', async () => {
    const narrowed = await search(alice, `q=pancake&groupIds=${inLaws.id}`)
    expect(narrowed.body.items.map((p: { content: string }) => p.content)).toEqual(['PANCAKE dinner'])

    const refused = await search(alice, `q=pancake&groupIds=${family.id},${other.id}`)
    expect(refused.status).toBe(403)
  })

  it('finds a post by a comment on it and says which comment matched', async () => {
    const post = await createPost({ groupId: family.id, authorId: alice.id, content: 'Holiday photos' })
    const comment = await createComment({ postId: post.id, authorId: bob.id, content: 'That lighthouse looks amazing' })

    const { body } = await search(alice, 'q=LIGHTHOUSE')
    expect(body.items).toHaveLength(1)
    expect(body.items[0].id).toBe(post.id)
    expect(body.items[0].searchMatch).toEqual({
      commentId: comment.id,
      excerpt: 'That lighthouse looks amazing',
      author: { id: bob.id, name: 'Bob' },
    })
  })

  it('leaves searchMatch out when the post text itself matches', async () => {
    const post = await createPost({ groupId: family.id, authorId: alice.id, content: 'Our windmill trip' })
    await createComment({ postId: post.id, authorId: bob.id, content: 'Nice windmill' })
    const { body } = await search(alice, 'q=windmill')
    expect(body.items).toHaveLength(1)
    expect(body.items[0].searchMatch).toBeUndefined()
  })

  it('finds a trip by its title or destination', async () => {
    const trip = await prisma.post.create({
      data: {
        groupId: family.id,
        authorId: alice.id,
        type: 'TRIP',
        typeData: { title: 'Summer roadtrip', destination: 'Dolomites', startDate: '2026-07-01' },
      },
    })
    expect((await search(alice, 'q=roadtrip')).body.items.map((p: { id: string }) => p.id)).toEqual([trip.id])
    expect((await search(alice, 'q=dolomites')).body.items.map((p: { id: string }) => p.id)).toEqual([trip.id])
    expect((await search(alice, 'q=dolomites&types=UPDATE')).body.items).toEqual([])
  })

  it('never returns a circle post, or one found through its comments, to a non-member', async () => {
    const circle = await prisma.circle.create({
      data: { groupId: family.id, name: 'Surprise', members: { create: { userId: bob.id } } },
    })
    const secret = await prisma.post.create({
      data: { groupId: family.id, authorId: bob.id, circleId: circle.id, content: 'Zeppelin surprise party' },
    })
    await createComment({ postId: secret.id, authorId: bob.id, content: 'Bring the zeppelin cake' })

    expect((await search(alice, 'q=zeppelin')).body.items).toEqual([])
    expect((await search(bob, 'q=zeppelin')).body.items.map((p: { id: string }) => p.id)).toEqual([secret.id])
  })

  it('pages through merged matches newest first without gaps or repeats', async () => {
    const ids: string[] = []
    for (let i = 0; i < 7; i++) {
      const createdAt = new Date(Date.UTC(2020, 0, 1 + i))
      if (i % 2 === 0) {
        const post = await prisma.post.create({
          data: { groupId: family.id, authorId: alice.id, content: `Quokka number ${i}`, createdAt },
        })
        ids.unshift(post.id)
      } else {
        const post = await prisma.post.create({
          data: { groupId: family.id, authorId: alice.id, content: `Entry ${i}`, createdAt },
        })
        await createComment({ postId: post.id, authorId: bob.id, content: 'a quokka!' })
        ids.unshift(post.id)
      }
    }

    const seen: string[] = []
    let cursor: string | null = null
    do {
      const { body } = await search(alice, `q=quokka&take=3${cursor ? `&cursor=${cursor}` : ''}`)
      seen.push(...body.items.map((p: { id: string }) => p.id))
      cursor = body.nextCursor
    } while (cursor)
    expect(seen).toEqual(ids)
  })

  it('shows a cross-posted match once', async () => {
    const createdAt = new Date()
    for (const groupId of [family.id, inLaws.id]) {
      await prisma.post.create({
        data: { groupId, authorId: alice.id, content: 'Narwhal news', crossPostId: 'cross-1', createdAt },
      })
    }
    expect((await search(alice, 'q=narwhal')).body.items).toHaveLength(1)
  })

  it('cuts a long comment down to an excerpt around the match', () => {
    const text = `${'lorem ipsum '.repeat(30)}needle ${'dolor sit '.repeat(30)}`
    const excerpt = searchExcerpt(text, 'NEEDLE')
    expect(excerpt).toContain('needle')
    expect(excerpt.length).toBeLessThanOrEqual(162)
    expect(excerpt.startsWith('…')).toBe(true)
  })
})
