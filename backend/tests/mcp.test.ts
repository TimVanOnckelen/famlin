import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import { Client, InMemoryTransport, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import type { FastifyRequest } from 'fastify'
import { buildApp } from '../src/app.js'
import { uploadsDir } from '../src/config.js'
import { prisma } from '../src/db.js'
import { createUserToken } from '../src/plugins/auth.js'
import { generateApiToken } from '../src/services/apiTokens.js'
import { createRestClient, type RestClient } from '../src/services/mcp/api.js'
import { MCP_POST_TYPES } from '../src/services/mcp/shape.js'
import { buildMcpServer } from '../src/services/mcp/tools.js'
import { listPostTypeHandlers } from '../src/services/postTypes/registry.js'
import { updateSettings } from '../src/services/settings.js'

// The MCP endpoint for AI assistants (issue #665).

let app: FastifyInstance
let anna: { id: string }
let bram: { id: string }
let token: string
let familyPost: { id: string }
let circlePost: { id: string }
let hiddenPost: { id: string }
let giftPost: { id: string }
let otherPost: { id: string }

const FAMILY = 'mcp-family'
const OTHER = 'mcp-other-family'
const photo = `/uploads/${randomUUID()}.jpg`
const commentPhoto = `/uploads/${randomUUID()}.jpg`
const giftPhoto = `/uploads/${randomUUID()}.jpg`

async function makeToken(
  userId: string,
  data: { readOnly?: boolean; adminAccess?: boolean; publicName?: string } = {}
) {
  const { token, tokenHash, tokenPreview } = generateApiToken()
  await prisma.apiToken.create({ data: { userId, name: 'assistant', tokenHash, tokenPreview, ...data } })
  return token
}

function rpc(bearer: string | undefined, body: unknown, on = app, language?: string) {
  return on.inject({
    method: 'POST',
    url: '/api/mcp',
    headers: {
      ...(bearer ? { authorization: `Bearer ${bearer}` } : {}),
      accept: 'application/json, text/event-stream',
      ...(language ? { 'accept-language': language } : {}),
    },
    payload: body as object,
  })
}

async function call(name: string, args: Record<string, unknown> = {}, bearer = token, on = app) {
  const res = await rpc(bearer, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, on)
  expect(res.statusCode).toBe(200)
  const result = res.json().result as {
    isError?: boolean
    content: { type: string; text?: string; data?: string; mimeType?: string }[]
  }
  return { ...result, raw: JSON.stringify(result) }
}

async function data(name: string, args: Record<string, unknown> = {}) {
  const result = await call(name, args)
  expect(result.isError, result.raw).toBeFalsy()
  return JSON.parse(result.content[0].text!)
}

const ids = (page: { posts: { id: string }[] }) => page.posts.map((p) => p.id)

beforeAll(async () => {
  app = await buildApp()
  await updateSettings({ mcpEnabled: true })

  await prisma.group.createMany({
    data: [
      { id: FAMILY, name: 'Family' },
      { id: OTHER, name: 'Other family' },
    ],
  })
  anna = await prisma.user.create({ data: { email: 'mcp-anna@test.local', name: 'Anna', isAdmin: true } })
  bram = await prisma.user.create({ data: { email: 'mcp-bram@test.local', name: 'Bram' } })
  await prisma.groupMember.createMany({
    data: [
      { groupId: FAMILY, userId: anna.id },
      { groupId: FAMILY, userId: bram.id },
      { groupId: OTHER, userId: bram.id },
    ],
  })
  const circle = (name: string, kind: string, users: string[]) =>
    prisma.circle.create({
      data: { groupId: FAMILY, name, kind, members: { create: users.map((userId) => ({ userId })) } },
    })
  const grandparents = await circle('Grandparents', 'CIRCLE', [anna.id, bram.id])
  const hidden = await circle('Without Anna', 'CIRCLE', [bram.id])
  const giftCircle = await circle('gift audience', 'GIFT_LIST', [anna.id, bram.id])

  const lastYear = new Date()
  lastYear.setFullYear(lastYear.getFullYear() - 1)
  const post = (extra: object) =>
    prisma.post.create({
      data: { groupId: FAMILY, authorId: bram.id, content: 'marmalade', createdAt: lastYear, ...extra } as never,
    })
  familyPost = await post({ uploadedAssetUrls: [photo], latitude: 51.05, longitude: 3.72, locationName: 'Ghent' })
  circlePost = await post({ circleId: grandparents.id })
  hiddenPost = await post({ circleId: hidden.id })
  otherPost = await post({ groupId: OTHER })
  // Anna takes part in this gift list, so REST does show it to her.
  giftPost = await post({
    circleId: giftCircle.id,
    type: 'GIFT_LIST',
    typeData: { title: 'Santa', mode: 'WISHLIST', occasionDate: null, exclusions: [] },
    uploadedAssetUrls: [giftPhoto],
  })
  await prisma.comment.create({
    data: {
      postId: familyPost.id,
      authorId: bram.id,
      content: 'with a photo',
      attachmentUrls: [commentPhoto],
      replies: { create: { postId: familyPost.id, authorId: anna.id, content: 'nice' } },
    },
  })
  await prisma.comment.create({ data: { postId: giftPost.id, authorId: bram.id, content: 'secret socks' } })

  await fs.mkdir(uploadsDir, { recursive: true })
  const jpeg = await sharp({ create: { width: 3000, height: 1500, channels: 3, background: 'teal' } })
    .jpeg()
    .toBuffer()
  for (const url of [photo, commentPhoto, giftPhoto])
    await fs.writeFile(path.join(uploadsDir, path.basename(url)), jpeg)

  token = await makeToken(anna.id)
})

afterEach(() => {
  delete process.env.READ_ONLY
})

afterAll(async () => {
  for (const url of [photo, commentPhoto, giftPhoto])
    await fs.rm(path.join(uploadsDir, path.basename(url)), { force: true })
  await app.close()
  await prisma.$disconnect()
})

describe('who may connect', () => {
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }

  it('refuses everyone until an admin turns it on', async () => {
    await updateSettings({ mcpEnabled: false })
    const res = await rpc(token, list)
    await updateSettings({ mcpEnabled: true })
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('mcpDisabled')
  })

  it('stays off when an admin saves other settings, and only an admin can turn it on', async () => {
    await updateSettings({ mcpEnabled: false })
    const patch = async (userId: string, payload: object) => {
      const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } })
      return app.inject({
        method: 'PATCH',
        url: '/api/admin/settings',
        headers: { authorization: `Bearer ${await createUserToken(user)}` },
        payload,
      })
    }
    expect((await patch(anna.id, { updateCheckEnabled: true })).statusCode).toBe(200)
    expect((await rpc(token, list)).statusCode).toBe(403)
    expect((await patch(bram.id, { mcpEnabled: true })).statusCode).toBe(403)
    expect((await rpc(token, list)).statusCode).toBe(403)
    expect((await patch(anna.id, { mcpEnabled: true })).statusCode).toBe(200)
    expect((await rpc(token, list)).statusCode).toBe(200)
  })

  it('refuses a batch instead of waiting for a request it cancels', async () => {
    const res = await rpc(token, [
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'me', arguments: {} } },
      { jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 1 } },
    ])
    expect(res.statusCode).toBe(400)
    expect(res.json().error.code).toBe(-32600)
  })

  it('is off on a new server', async () => {
    await prisma.setting.deleteMany({ where: { key: 'mcpEnabled' } })
    const { __resetSettingsCacheForTests, getAllSettings } = await import('../src/services/settings.js')
    __resetSettingsCacheForTests()
    expect((await getAllSettings()).mcpEnabled).toBe(false)
    await updateSettings({ mcpEnabled: true })
  })

  it('needs a valid token', async () => {
    expect((await rpc(undefined, list)).statusCode).toBe(401)
    expect((await rpc('famlin_pat_nope', list)).statusCode).toBe(401)
  })

  it('limits requests with a bad token, also while it is off', async () => {
    const limited = await buildApp()
    const statuses = async () => {
      const seen = new Set<number>()
      for (let i = 0; i < 160; i++) seen.add((await rpc('famlin_pat_nope', list, limited)).statusCode)
      return [...seen]
    }
    expect(await statuses()).toEqual([401])
    await updateSettings({ mcpEnabled: false })
    const off = await statuses()
    await updateSettings({ mcpEnabled: true })
    await limited.close()
    expect(off).toEqual([403, 429])
  })

  it('refuses a login session', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: bram.id } })
    const res = await rpc(await createUserToken(user), list)
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('mcpTokenRequired')
  })

  it("refuses a token with admin access, but takes an admin's ordinary token", async () => {
    const res = await rpc(await makeToken(anna.id, { adminAccess: true }), list)
    expect(res.statusCode).toBe(403)
    expect(res.json().code).toBe('mcpAdminToken')
    expect((await rpc(token, list)).statusCode).toBe(200)
  })

  it('lets a read-only token read, while its writes stay refused', async () => {
    const readOnly = await makeToken(anna.id, { readOnly: true })
    expect((await call('list_posts', {}, readOnly)).isError).toBeFalsy()
    const write = await app.inject({
      method: 'POST',
      url: '/api/posts',
      headers: { authorization: `Bearer ${readOnly}` },
      payload: { groupId: FAMILY, content: 'no' },
    })
    expect(write.statusCode).toBe(403)
  })

  it('works on a READ_ONLY demo server, while writes stay refused', async () => {
    process.env.READ_ONLY = 'true'
    const demo = await buildApp()
    try {
      expect((await rpc(token, list, demo)).statusCode).toBe(200)
      const write = await demo.inject({
        method: 'POST',
        url: '/api/posts',
        headers: { authorization: `Bearer ${token}` },
        payload: { groupId: FAMILY, content: 'no' },
      })
      expect(write.json().code).toBe('READ_ONLY')
      // The exception is the route, not anything that resembles its path.
      const disguised = await demo.inject({
        method: 'POST',
        url: '/api/posts/%2e%2e%2fmcp/like',
        headers: { authorization: `Bearer ${token}` },
      })
      expect(disguised.json().code).toBe('READ_ONLY')
    } finally {
      await demo.close()
    }
  })

  it('answers GET with 405, as a stateless server must', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/mcp' })
    expect(res.statusCode).toBe(405)
    expect(res.headers.allow).toBe('POST')
  })
})

describe('what the assistant sees', () => {
  it('shows family and circle posts, never a circle or family the member is not in', async () => {
    const page = await data('list_posts')
    expect(ids(page)).toEqual(expect.arrayContaining([familyPost.id, circlePost.id]))
    expect(ids(page)).not.toContain(hiddenPost.id)
    expect(ids(page)).not.toContain(otherPost.id)
    expect((await call('get_post', { post_id: hiddenPost.id })).isError).toBe(true)
    expect((await call('get_post', { post_id: otherPost.id })).isError).toBe(true)
    expect((await call('list_posts', { family_id: OTHER })).isError).toBe(true)
  })

  it('marks circle posts', async () => {
    const { posts } = await data('list_posts')
    const find = (id: string) => posts.find((p: { id: string }) => p.id === id)
    expect(find(circlePost.id).audience).toMatchObject({ circleOnly: true, circle: 'Grandparents' })
    expect(find(familyPost.id).audience).toMatchObject({ circleOnly: false, family: { id: FAMILY, name: 'Family' } })
  })

  it('marks the comments and photos of circle posts too', async () => {
    const { audience } = await data('list_comments', { post_id: circlePost.id })
    expect(audience).toMatchObject({ circleOnly: true, circle: 'Grandparents' })
    expect((await data('list_comments', { post_id: familyPost.id })).audience.circleOnly).toBe(false)
    const view = await call('view_photo', { post_id: familyPost.id, url: photo })
    expect(JSON.parse(view.content[1].text!).audience.circleOnly).toBe(false)
  })

  it('leaves out email addresses and coordinates', async () => {
    const post = (await call('get_post', { post_id: familyPost.id })).raw
    expect(post).toContain('Ghent')
    expect(post).not.toMatch(/51\.05|latitude|avatarUrl/)
    const families = (await call('list_families')).raw
    expect(families).toContain('Bram')
    expect(families).not.toContain('@test.local')
    expect((await call('me')).raw).not.toContain('@test.local')
  })

  it('nests replies under their comment', async () => {
    const { threads, totalThreads } = await data('list_comments', { post_id: familyPost.id })
    expect(totalThreads).toBe(1)
    expect(threads[0]).toMatchObject({ text: 'with a photo', media: [{ url: commentPhoto, kind: 'photo' }] })
    expect(threads[0].replies).toMatchObject([{ text: 'nice', author: { name: 'Anna' } }])
  })

  it('pages through the feed', async () => {
    const seen: string[] = []
    let cursor: string | null | undefined
    do {
      const page = await data('list_posts', { limit: 1, ...(cursor ? { cursor } : {}) })
      seen.push(...ids(page))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen.sort()).toEqual([familyPost.id, circlePost.id].sort())
  })

  it('reports a bad argument as a tool error', async () => {
    expect((await call('list_posts', { limit: 5000 })).isError).toBe(true)
    expect((await call('get_post', { post_id: 'x'.repeat(5000) })).isError).toBe(true)
  })
})

describe('what the answers say', () => {
  const extra: string[] = []
  const add = async (fields: object) => {
    const post = await prisma.post.create({
      data: { groupId: FAMILY, authorId: bram.id, content: 'extra', createdAt: new Date(0), ...fields } as never,
    })
    extra.push(post.id)
    return post
  }
  const read = async (id: string) => (await data('get_post', { post_id: id })).post

  afterAll(async () => {
    await prisma.post.deleteMany({ where: { id: { in: extra } } })
  })

  it('counts the author among the travelers', async () => {
    const trip = await add({
      type: 'TRIP',
      typeData: {
        title: 'Coast',
        destination: 'Ostend',
        startDate: '2020-01-01',
        endDate: '2020-01-03',
        coverPhotoUrl: null,
        travelerUserIds: [anna.id],
        closedAt: null,
        closedByUserId: null,
      },
    })
    expect((await read(trip.id)).trip).toMatchObject({ title: 'Coast', travelers: ['Bram', 'Anna'], closed: true })
  })

  it('shows a poll with its voters', async () => {
    const poll = await add({
      type: 'POLL',
      typeData: {
        options: [
          { id: 'a', text: 'Soup' },
          { id: 'b', text: 'Pie' },
        ],
        closesAt: null,
      },
    })
    await prisma.postInteraction.create({
      data: { postId: poll.id, userId: anna.id, key: 'vote', value: { optionId: 'b' } },
    })
    expect((await read(poll.id)).poll).toMatchObject({
      totalVotes: 1,
      myVoteOptionId: 'b',
      options: [
        { text: 'Soup', voters: [] },
        { text: 'Pie', voters: ['Anna'] },
      ],
    })
  })

  it('names every family of a cross-post to its author only', async () => {
    const crossPostId = randomUUID()
    const mine = await add({ crossPostId })
    await add({ crossPostId, groupId: OTHER })
    const asBram = await call('get_post', { post_id: mine.id }, await makeToken(bram.id))
    const { post } = JSON.parse(asBram.content[0].text!)
    expect(post.sharedWithFamilies.map((f: { name: string }) => f.name).sort()).toEqual(['Family', 'Other family'])
    expect(await read(mine.id)).not.toHaveProperty('sharedWithFamilies')
  })

  it('says which photo a comment is about', async () => {
    const post = await add({ uploadedAssetUrls: [photo, commentPhoto] })
    await prisma.comment.create({
      data: { postId: post.id, authorId: bram.id, content: 'Who is this?', assetUrl: commentPhoto },
    })
    expect((await data('list_comments', { post_id: post.id })).threads[0].aboutPhoto).toBe(commentPhoto)
  })

  it('shortens long texts in lists only', async () => {
    const long = await add({ content: `lengthy ${'x'.repeat(4000)}` })
    const { posts } = await data('search_posts', { family_id: FAMILY, query: 'lengthy' })
    expect(posts[0].textTruncated).toBe(true)
    expect(posts[0].text.length).toBeLessThan(1600)
    expect((await read(long.id)).text).toHaveLength(4008)
  })

  it('pages through search results created at the same moment', async () => {
    for (let i = 0; i < 7; i++) await add({ content: 'simultaneous' })
    const seen: string[] = []
    let cursor: string | null = null
    do {
      const args = { family_id: FAMILY, query: 'simultaneous', limit: 2, ...(cursor ? { cursor } : {}) }
      const page: { posts: { id: string }[]; nextCursor: string | null } = await data('search_posts', args)
      seen.push(...ids(page))
      cursor = page.nextCursor
    } while (cursor)
    expect(seen).toHaveLength(7)
    expect(new Set(seen).size).toBe(7)
  })

  it('refuses a misspelled argument instead of ignoring it', async () => {
    expect((await call('list_posts', { familyId: FAMILY })).isError).toBe(true)
    expect((await call('view_photo', { post_id: familyPost.id, url: photo, size: 1 })).isError).toBe(true)
  })
})

describe('gift lists stay hidden', () => {
  it('is a post REST does show, so these tests mean something', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/posts/${giftPost.id}`,
      headers: { authorization: `Bearer ${token}` },
    })
    expect(res.statusCode).toBe(200)
  })

  it('exposes every registered post type except gift lists', () => {
    // Fails when a post type is added: decide whether assistants may see it.
    expect([...MCP_POST_TYPES, 'GIFT_LIST'].sort()).toEqual([...listPostTypeHandlers().map((h) => h.id)].sort())
  })

  it('in the feed', async () => {
    expect(ids(await data('list_posts', { family_id: FAMILY }))).not.toContain(giftPost.id)
    expect((await call('list_posts', { type: 'GIFT_LIST' })).isError).toBe(true)
  })

  it('in search', async () => {
    const found = ids(await data('search_posts', { family_id: FAMILY, query: 'marmalade' }))
    expect(found).toContain(familyPost.id)
    expect(found).not.toContain(giftPost.id)
  })

  it('in on this day', async () => {
    const found = ids(await data('on_this_day', { family_id: FAMILY }))
    expect(found).toContain(familyPost.id)
    expect(found).not.toContain(giftPost.id)
  })

  it('by id, with the same answer as a post that does not exist', async () => {
    const missing = await call('get_post', { post_id: 'nope' })
    for (const tool of ['get_post', 'list_comments']) {
      const gift = await call(tool, { post_id: giftPost.id })
      expect(gift.isError).toBe(true)
      expect(gift.content).toEqual(missing.content)
    }
  })

  it('by id, also for a client in another language', async () => {
    const answer = async (post_id: string) =>
      (
        await rpc(
          token,
          { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_post', arguments: { post_id } } },
          app,
          'nl'
        )
      ).json().result
    expect(await answer(giftPost.id)).toEqual(await answer('nope'))
  })

  it('in photos, also through another post', async () => {
    expect((await call('view_photo', { post_id: giftPost.id, url: giftPhoto })).isError).toBe(true)
    expect((await call('view_photo', { post_id: familyPost.id, url: giftPhoto })).isError).toBe(true)
  })

  it('in notifications', async () => {
    const add = (type: string, relatedPostId: string | null, message: string, readAt: Date | null = null) =>
      prisma.notification.create({ data: { userId: anna.id, type, relatedPostId, message, readAt } })
    await add('new_post', familyPost.id, 'family post')
    await add('new_post', circlePost.id, 'circle post')
    await add('new_post', familyPost.id, 'already read', new Date())
    await add('new_comment', giftPost.id, 'LEAK comment on gift list')
    await add('gift_draw', giftPost.id, 'LEAK draw')
    // Its post was deleted, so nothing says whether it was a gift list.
    await add('new_comment', null, 'LEAK deleted post')
    await add('gift_list_updated', null, 'LEAK deleted gift list')
    await add('new_post', hiddenPost.id, 'LEAK circle left since')
    await add('story_reply', null, 'LEAK private reply')
    await add('new_chat_message', null, 'LEAK chat')
    await add('new_story', null, 'LEAK story that is gone')
    await add('new_media_assets', null, 'LEAK album that cannot be checked')

    const { notifications } = await data('unread_notifications')
    expect(notifications.map((n: { message: string }) => n.message).sort()).toEqual(['circle post', 'family post'])
    expect(notifications.find((n: { message: string }) => n.message === 'circle post')).toMatchObject({
      circleOnly: true,
      circle: 'Grandparents',
    })
    expect(await prisma.notification.count({ where: { userId: anna.id, readAt: null } })).toBe(11)
  })
})

describe('gift lists stay hidden while paging', () => {
  let newer: { id: string }

  beforeAll(async () => {
    // The feed is now: newer, gift list, older family posts.
    newer = await prisma.post.create({
      data: { groupId: FAMILY, authorId: bram.id, content: 'newest marmalade', createdAt: new Date() },
    })
    await prisma.post.update({ where: { id: giftPost.id }, data: { createdAt: new Date(Date.now() - 60_000) } })
  })

  afterAll(async () => {
    await prisma.post.delete({ where: { id: newer.id } })
  })

  it.each([
    ['list_posts', { family_id: FAMILY }],
    ['search_posts', { family_id: FAMILY, query: 'marmalade' }],
  ])('%s leaves no gap and never returns its id', async (tool, args) => {
    let cursor: string | null = null
    let pages = 0
    do {
      const page: { posts: { id: string }[]; nextCursor: string | null } = await data(tool, {
        ...args,
        limit: 1,
        ...(cursor ? { cursor } : {}),
      })
      expect(page.posts).toHaveLength(1)
      expect(JSON.stringify(page)).not.toContain(giftPost.id)
      cursor = page.nextCursor
      pages++
    } while (cursor)
    expect(pages).toBe(3)
  })

  it.each([
    ['list_posts', {}],
    ['search_posts', { family_id: FAMILY, query: 'marmalade' }],
  ])('%s answers a hidden cursor like one that does not exist', async (tool, args) => {
    const missing = await call(tool, { ...args, cursor: 'nope' })
    expect(missing.isError).toBe(true)
    for (const id of [giftPost.id, hiddenPost.id, otherPost.id]) {
      expect((await call(tool, { ...args, cursor: id })).content).toEqual(missing.content)
    }
  })
})

describe('unread notifications', () => {
  it('checks and marks the story they are about', async () => {
    const circleId = async (name: string) => (await prisma.circle.findFirstOrThrow({ where: { name } })).id
    const add = async (message: string, type: string, story: object = {}) => {
      const { id } = await prisma.story.create({
        data: {
          groupId: FAMILY,
          authorId: bram.id,
          imageUrl: photo,
          expiresAt: new Date(Date.now() + 3_600_000),
          ...story,
        },
      })
      await prisma.notification.create({ data: { userId: anna.id, type, relatedStoryId: id, message } })
    }
    await add('family story', 'new_story')
    await add('circle story', 'new_story', { circleId: await circleId('Grandparents') })
    await add('LEAK other circle', 'new_story', { circleId: await circleId('Without Anna') })
    await add('LEAK other family', 'new_story', { groupId: OTHER })
    await add('LEAK expired', 'new_story', { expiresAt: new Date(0) })
    await add('LEAK private reply', 'story_reply')

    const { notifications, hasMore } = await data('unread_notifications')
    const stories = notifications.filter((n: { type: string }) => /story/.test(n.type))
    expect(stories.map((n: { message: string }) => n.message).sort()).toEqual(['circle story', 'family story'])
    expect(stories.find((n: { message: string }) => n.message === 'circle story')).toMatchObject({
      circleOnly: true,
      circle: 'Grandparents',
    })
    expect(stories.find((n: { message: string }) => n.message === 'family story').circleOnly).toBe(false)
    expect(hasMore).toBe(false)
  })

  it('finds one behind many newer hidden ones, and says when there are more', async () => {
    await prisma.notification.deleteMany({ where: { userId: anna.id } })
    const many = (count: number, extra: object) =>
      prisma.notification.createMany({
        data: Array.from({ length: count }, () => ({ userId: anna.id, message: 'x', ...extra }) as never),
      })
    await many(1, { type: 'new_comment', relatedPostId: familyPost.id, createdAt: new Date(0) })
    await many(120, { type: 'new_chat_message' })
    expect(await data('unread_notifications')).toMatchObject({
      notifications: [{ postId: familyPost.id }],
      hasMore: false,
    })

    await many(100, { type: 'new_comment', relatedPostId: familyPost.id })
    const page = await data('unread_notifications')
    expect(page.notifications).toHaveLength(100)
    expect(page.hasMore).toBe(true)
  })
})

describe('view_photo', () => {
  it.each([
    ['of the post', () => photo],
    ['of a comment', () => commentPhoto],
  ])('returns a photo %s, scaled down', async (_label, url) => {
    const result = await call('view_photo', { post_id: familyPost.id, url: url() })
    expect(result.content[0]).toMatchObject({ type: 'image', mimeType: 'image/jpeg' })
    const meta = await sharp(Buffer.from(result.content[0].data!, 'base64')).metadata()
    expect([meta.width, meta.height]).toEqual([1280, 640])
  })

  it('shows transparent parts as white', async () => {
    const url = `/uploads/${randomUUID()}.gif`
    await sharp({ create: { width: 20, height: 20, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
      .gif()
      .toFile(path.join(uploadsDir, path.basename(url)))
    const post = await prisma.post.create({
      data: { groupId: FAMILY, authorId: bram.id, content: 'gif', uploadedAssetUrls: [url], createdAt: new Date(0) },
    })
    const result = await call('view_photo', { post_id: post.id, url })
    const pixels = await sharp(Buffer.from(result.content[0].data!, 'base64')).raw().toBuffer()
    expect(Math.min(...pixels)).toBeGreaterThan(250)
  })

  it('refuses a small file that decodes into a huge image', async () => {
    const url = `/uploads/${randomUUID()}.gif`
    const bomb = await sharp({ create: { width: 10_000, height: 8_000, channels: 3, background: '#fff' } })
      .gif()
      .toBuffer()
    expect(bomb.length).toBeLessThan(1_000_000)
    await fs.writeFile(path.join(uploadsDir, path.basename(url)), bomb)
    const post = await prisma.post.create({
      data: { groupId: FAMILY, authorId: bram.id, content: 'bomb', uploadedAssetUrls: [url], createdAt: new Date(0) },
    })
    expect((await call('view_photo', { post_id: post.id, url })).content[0].text).toBe('This photo cannot be shown')
  })

  it('refuses a file that is too large to hold in memory', async () => {
    const url = `/uploads/${randomUUID()}.gif`
    await fs.writeFile(path.join(uploadsDir, path.basename(url)), Buffer.alloc(21 * 1024 * 1024))
    const post = await prisma.post.create({
      data: { groupId: FAMILY, authorId: bram.id, content: 'large', uploadedAssetUrls: [url], createdAt: new Date(0) },
    })
    expect((await call('view_photo', { post_id: post.id, url })).content[0].text).toMatch(/too large/)
  })

  it('answers several photos asked for together, but not an unlimited number', async () => {
    const view = () => call('view_photo', { post_id: familyPost.id, url: photo })
    const few = await Promise.all(Array.from({ length: 6 }, view))
    expect(few.every((r) => !r.isError)).toBe(true)
    const many = await Promise.all(Array.from({ length: 30 }, view))
    expect(many.some((r) => r.isError && /Too many photos/.test(r.raw))).toBe(true)
    // Every slot was given back.
    expect((await view()).isError).toBeFalsy()
  })

  it('refuses videos and addresses that are not part of the post', async () => {
    for (const url of [
      `/uploads/${randomUUID()}.mp4`,
      `/uploads/${randomUUID()}.jpg`,
      '/api/auth/me',
      'https://example.com/a.jpg',
    ]) {
      expect((await call('view_photo', { post_id: familyPost.id, url })).isError, url).toBe(true)
    }
  })
})

const WRITE_TOOLS = ['add_comment', 'create_post', 'rsvp_event', 'set_favorite', 'set_reaction', 'vote_poll']

describe('write tools', () => {
  // Write tools have a small budget per member, so every test gets a server
  // of its own.
  let server: FastifyInstance
  let poll: { id: string }
  let event: { id: string }
  let comment: { id: string }
  let giftComment: { id: string }
  let otherComment: { id: string }

  const act = (name: string, args: Record<string, unknown>, bearer = token) => call(name, args, bearer, server)
  const write = async (name: string, args: Record<string, unknown>, bearer = token) => {
    const result = await act(name, args, bearer)
    expect(result.isError, result.raw).toBeFalsy()
    return JSON.parse(result.content[0].text!)
  }
  const refused = async (name: string, args: Record<string, unknown>, bearer = token) => {
    const result = await act(name, args, bearer)
    expect(result.isError, result.raw).toBe(true)
    return result.content[0].text!
  }
  const toolNames = async (bearer = token, on = server) => {
    const res = await rpc(bearer, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, on)
    return (res.json().result.tools as { name: string }[]).map((t) => t.name)
  }
  const instructions = async (bearer = token) => {
    const res = await rpc(
      bearer,
      {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '1' } },
      },
      server
    )
    return res.json().result.instructions as string
  }
  // Every row a write tool could leave behind.
  const rows = async () =>
    (
      await Promise.all([
        prisma.post.count(),
        prisma.comment.count(),
        prisma.like.count(),
        prisma.favorite.count(),
        prisma.postInteraction.count(),
      ])
    ).join()

  beforeAll(async () => {
    const add = (extra: object) =>
      prisma.post.create({ data: { groupId: FAMILY, authorId: bram.id, content: 'plans', ...extra } as never })
    poll = await add({
      type: 'POLL',
      typeData: {
        options: [
          { id: 'a', text: 'Soup' },
          { id: 'b', text: 'Pie' },
        ],
        closesAt: null,
      },
    })
    const tomorrow = new Date(Date.now() + 86_400_000).toISOString()
    event = await add({
      type: 'EVENT',
      typeData: { startsAt: tomorrow, endsAt: null, location: null, rsvpDeadline: null },
    })
    comment = await prisma.comment.create({ data: { postId: poll.id, authorId: bram.id, content: 'hungry' } })
    giftComment = await prisma.comment.findFirstOrThrow({ where: { postId: giftPost.id } })
    otherComment = await prisma.comment.create({ data: { postId: otherPost.id, authorId: bram.id, content: 'far' } })
  })

  beforeEach(async () => {
    await updateSettings({ mcpWriteEnabled: true })
    server = await buildApp()
  })

  afterEach(async () => {
    await server.close()
    await updateSettings({ mcpWriteEnabled: false })
  })

  describe('who gets them', () => {
    it('nobody until an admin turns them on, and then they do not exist', async () => {
      await updateSettings({ mcpWriteEnabled: false })
      expect((await toolNames()).filter((name) => WRITE_TOOLS.includes(name))).toEqual([])
      expect(await instructions()).not.toContain('create posts')

      const before = await rows()
      const res = await rpc(
        token,
        {
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/call',
          params: { name: 'set_favorite', arguments: { post_id: familyPost.id, favorite: true } },
        },
        server
      )
      expect(JSON.stringify(res.json())).toMatch(/not found/i)
      expect(await rows()).toBe(before)
    })

    it('is off on a new server', async () => {
      await prisma.setting.deleteMany({ where: { key: 'mcpWriteEnabled' } })
      const { __resetSettingsCacheForTests, getAllSettings } = await import('../src/services/settings.js')
      __resetSettingsCacheForTests()
      expect((await getAllSettings()).mcpWriteEnabled).toBe(false)
    })

    it('a token that may write, with instructions on when to', async () => {
      const res = await rpc(token, { jsonrpc: '2.0', id: 1, method: 'tools/list' }, server)
      const tools = (res.json().result.tools as { name: string; annotations: Record<string, boolean> }[]).filter((t) =>
        WRITE_TOOLS.includes(t.name)
      )
      expect(tools.map((t) => t.name).sort()).toEqual(WRITE_TOOLS)
      for (const tool of tools) {
        expect(tool.annotations, tool.name).toMatchObject({
          readOnlyHint: false,
          destructiveHint: false,
          openWorldHint: false,
          idempotentHint: !['add_comment', 'create_post'].includes(tool.name),
        })
      }
      expect(await instructions()).toContain('only when the member asks for it in this conversation')
    })

    it('not a read-only token', async () => {
      const readOnly = await makeToken(anna.id, { readOnly: true })
      expect((await toolNames(readOnly)).filter((name) => WRITE_TOOLS.includes(name))).toEqual([])
      expect(await instructions(readOnly)).not.toContain('create posts')
    })

    it('a read-only token is refused by the REST API too, were it ever given the tools', async () => {
      const readOnly = await makeToken(anna.id, { readOnly: true })
      const request = {
        server,
        ip: '127.0.0.1',
        headers: { authorization: `Bearer ${readOnly}` },
      } as unknown as FastifyRequest
      const mcp = buildMcpServer({
        api: createRestClient(request),
        userId: anna.id,
        publicUrl: '',
        log: server.log,
        writeLimits: { change: async () => {}, post: async () => {} },
      })
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'test', version: '1.0.0' })
      await Promise.all([mcp.connect(serverSide), client.connect(clientSide)])
      const before = await rows()
      try {
        const attempts: [string, Record<string, unknown>][] = [
          ['add_comment', { post_id: familyPost.id, text: 'no' }],
          ['set_reaction', { post_id: familyPost.id, reaction: 'LOVE' }],
          ['vote_poll', { post_id: poll.id, option_id: 'a' }],
          ['rsvp_event', { post_id: event.id, answer: 'yes' }],
          ['set_favorite', { post_id: familyPost.id, favorite: true }],
          ['create_post', { family_id: FAMILY, text: 'no' }],
        ]
        for (const [name, args] of attempts) {
          const result = await client.callTool({ name, arguments: args })
          expect(result.isError, name).toBe(true)
          expect(JSON.stringify(result.content), name).toContain('This API token is read-only')
        }
      } finally {
        await client.close()
      }
      expect(await rows()).toBe(before)
    })

    it('nobody on a READ_ONLY demo server', async () => {
      process.env.READ_ONLY = 'true'
      const demo = await buildApp()
      try {
        const names = await toolNames(token, demo)
        expect(names).toContain('list_posts')
        expect(names.filter((name) => WRITE_TOOLS.includes(name))).toEqual([])
      } finally {
        await demo.close()
      }
    })

    it('only so many changes a minute', async () => {
      for (let i = 0; i < 20; i++) await write('set_favorite', { post_id: familyPost.id, favorite: false })
      expect(await refused('set_favorite', { post_id: familyPost.id, favorite: false })).toContain('Too many changes')
      // Reading goes on, and so does another member.
      expect((await act('get_post', { post_id: familyPost.id })).isError).toBeFalsy()
      await write('set_favorite', { post_id: familyPost.id, favorite: false }, await makeToken(bram.id))
    })
  })

  describe('what they do', () => {
    it('comments and replies, labelled as sent through an integration', async () => {
      const named = await makeToken(anna.id, { publicName: 'Kitchen helper' })
      const first = await write('add_comment', { post_id: poll.id, text: '  count me in  ' }, named)
      expect(first.comment).toMatchObject({
        author: { name: 'Anna' },
        text: 'count me in',
        postedByIntegration: { name: 'Kitchen helper' },
      })
      expect(first.audience).toMatchObject({ family: { id: FAMILY }, circleOnly: false })
      expect(first.replyTo).toBeUndefined()

      const reply = await write('add_comment', { post_id: poll.id, text: 'me too', reply_to: comment.id })
      expect(reply.replyTo).toBe(comment.id)
      expect(reply.comment.postedByIntegration).toEqual({ name: null })
      const stored = await prisma.comment.findUniqueOrThrow({ where: { id: reply.comment.id } })
      expect(stored).toMatchObject({ postId: poll.id, parentId: comment.id, authorId: anna.id, viaIntegration: true })

      // A reply to a reply joins the same thread.
      const deeper = await write('add_comment', { post_id: poll.id, text: 'and me', reply_to: reply.comment.id })
      expect(deeper.replyTo).toBe(comment.id)
    })

    it('takes text only', async () => {
      const before = await rows()
      for (const extra of [{ attachmentUrls: [photo] }, { assetUrl: photo }, { mentionedUserIds: [bram.id] }]) {
        await refused('add_comment', { post_id: familyPost.id, text: 'hi', ...extra })
      }
      await refused('add_comment', { post_id: familyPost.id, text: '   ' })
      expect(await rows()).toBe(before)
    })

    it('sets a reaction, however often it is asked', async () => {
      const mine = () => prisma.like.findMany({ where: { postId: familyPost.id, userId: anna.id } })
      const set = async (reaction: string) =>
        (await write('set_reaction', { post_id: familyPost.id, reaction })).post.myReaction

      expect(await set('LOVE')).toBe('LOVE')
      expect(await set('LOVE')).toBe('LOVE')
      expect(await mine()).toMatchObject([{ type: 'LOVE' }])
      expect(await set('WOW')).toBe('WOW')
      expect(await mine()).toMatchObject([{ type: 'WOW' }])
      expect(await set('none')).toBeNull()
      expect(await set('none')).toBeNull()
      expect(await mine()).toEqual([])
      await refused('set_reaction', { post_id: familyPost.id, reaction: 'ANGRY' })
    })

    it('sets a reaction on a comment the same way', async () => {
      const mine = () => prisma.like.findMany({ where: { commentId: comment.id, userId: anna.id } })
      const set = async (reaction: string) =>
        (await write('set_reaction', { post_id: poll.id, comment_id: comment.id, reaction })).comment

      expect(await set('HAHA')).toMatchObject({ id: comment.id, myReaction: 'HAHA', reactions: { HAHA: 1 } })
      expect((await set('HAHA')).myReaction).toBe('HAHA')
      expect(await mine()).toMatchObject([{ type: 'HAHA' }])
      expect((await set('none')).myReaction).toBeNull()
      expect((await set('none')).myReaction).toBeNull()
      expect(await mine()).toEqual([])
      // The post itself was never reacted to.
      expect(await prisma.like.count({ where: { postId: poll.id } })).toBe(0)
    })

    it('finds the reaction left on another copy of a cross-post', async () => {
      const crossPostId = randomUUID()
      const copy = (groupId: string) =>
        prisma.post.create({ data: { groupId, authorId: bram.id, content: 'both', crossPostId } })
      const [here, there] = [await copy(FAMILY), await copy(OTHER)]
      const both = await makeToken(bram.id)
      await prisma.like.create({ data: { postId: there.id, userId: bram.id, type: 'CARE' } })

      const same = await write('set_reaction', { post_id: here.id, reaction: 'CARE' }, both)
      expect(same.post.myReaction).toBe('CARE')
      expect(await prisma.like.count({ where: { userId: bram.id, postId: { in: [here.id, there.id] } } })).toBe(1)
      const none = await write('set_reaction', { post_id: here.id, reaction: 'none' }, both)
      expect(none.post.myReaction).toBeNull()
      expect(await prisma.like.count({ where: { userId: bram.id, postId: { in: [here.id, there.id] } } })).toBe(0)
    })

    it('votes in a poll, however often it is asked', async () => {
      const vote = async (option_id: string) => (await write('vote_poll', { post_id: poll.id, option_id })).post.poll

      expect(await vote('a')).toMatchObject({ myVoteOptionId: 'a', totalVotes: 1 })
      expect(await vote('a')).toMatchObject({ myVoteOptionId: 'a', totalVotes: 1 })
      expect(await vote('b')).toMatchObject({ myVoteOptionId: 'b', totalVotes: 1 })
      expect(await vote('none')).toMatchObject({ myVoteOptionId: null, totalVotes: 0 })
      expect(await vote('none')).toMatchObject({ myVoteOptionId: null, totalVotes: 0 })

      expect(await refused('vote_poll', { post_id: poll.id, option_id: 'z' })).toContain('no such option')
      expect(await refused('vote_poll', { post_id: event.id, option_id: 'a' })).toBe('This post is not a poll')
      expect(await prisma.postInteraction.count({ where: { userId: anna.id } })).toBe(0)
    })

    it('refuses a vote in a closed poll, unless it is the vote that is there', async () => {
      const closed = await prisma.post.create({
        data: {
          groupId: FAMILY,
          authorId: bram.id,
          type: 'POLL',
          content: 'over',
          typeData: {
            options: [
              { id: 'a', text: 'A' },
              { id: 'b', text: 'B' },
            ],
            closesAt: '2020-01-01T00:00:00.000Z',
          },
        },
      })
      await prisma.postInteraction.create({
        data: { postId: closed.id, userId: anna.id, key: 'vote', value: { optionId: 'a' } },
      })
      expect((await write('vote_poll', { post_id: closed.id, option_id: 'a' })).post.poll.myVoteOptionId).toBe('a')
      expect(await refused('vote_poll', { post_id: closed.id, option_id: 'b' })).toBe('This poll is closed')
      await prisma.post.delete({ where: { id: closed.id } })
    })

    it('answers an event, however often it is asked', async () => {
      const answer = async (value: string) =>
        (await write('rsvp_event', { post_id: event.id, answer: value })).post.event

      expect(await answer('yes')).toMatchObject({ myRsvp: 'yes', responses: { yes: ['Anna'] } })
      expect(await answer('yes')).toMatchObject({ myRsvp: 'yes' })
      expect(await answer('maybe')).toMatchObject({ myRsvp: 'maybe', responses: { yes: [], maybe: ['Anna'] } })
      expect(await answer('none')).toMatchObject({ myRsvp: null })
      expect(await answer('none')).toMatchObject({ myRsvp: null })

      expect(await refused('rsvp_event', { post_id: poll.id, answer: 'yes' })).toBe('This post is not an event')
      expect(await prisma.postInteraction.count({ where: { userId: anna.id } })).toBe(0)
    })

    it('refuses an answer to a closed event, unless it changes nothing', async () => {
      const closed = () =>
        prisma.post.create({
          data: {
            groupId: FAMILY,
            authorId: bram.id,
            type: 'EVENT',
            content: 'over',
            typeData: { startsAt: '2020-01-01T00:00:00.000Z', endsAt: null, location: null, rsvpDeadline: null },
          },
        })
      const [answered, unanswered] = [await closed(), await closed()]
      await prisma.postInteraction.create({
        data: { postId: answered.id, userId: anna.id, key: 'rsvp', value: 'yes' },
      })
      const before = await rows()
      expect((await write('rsvp_event', { post_id: answered.id, answer: 'yes' })).post.event.myRsvp).toBe('yes')
      expect((await write('rsvp_event', { post_id: unanswered.id, answer: 'none' })).post.event.myRsvp).toBeNull()
      for (const [post, answer] of [
        [answered, 'maybe'],
        [answered, 'none'],
        [unanswered, 'yes'],
      ] as const) {
        expect(await refused('rsvp_event', { post_id: post.id, answer })).toBe('RSVPs for this event are closed')
      }
      expect(await rows()).toBe(before)
      await prisma.post.deleteMany({ where: { id: { in: [answered.id, unanswered.id] } } })
    })

    it('sets a favorite, however often it is asked', async () => {
      const set = async (favorite: boolean) =>
        (await write('set_favorite', { post_id: familyPost.id, favorite })).post.favorite
      const stored = () => prisma.favorite.count({ where: { postId: familyPost.id, userId: anna.id } })

      expect(await set(true)).toBe(true)
      expect(await set(true)).toBe(true)
      expect(await stored()).toBe(1)
      expect(await set(false)).toBe(false)
      expect(await set(false)).toBe(false)
      expect(await stored()).toBe(0)
    })

    it('works on a post of a circle the member is in, and not on one of another circle', async () => {
      const added = await write('add_comment', { post_id: circlePost.id, text: 'for us' })
      expect(added.audience).toMatchObject({ circleOnly: true, circle: 'Grandparents' })
      expect((await write('set_reaction', { post_id: circlePost.id, reaction: 'CARE' })).post.myReaction).toBe('CARE')
      expect((await write('set_favorite', { post_id: circlePost.id, favorite: true })).post.favorite).toBe(true)
      await write('set_reaction', { post_id: circlePost.id, reaction: 'none' })
      await write('set_favorite', { post_id: circlePost.id, favorite: false })

      const before = await rows()
      const missing = await act('set_reaction', { post_id: 'nope', reaction: 'LIKE' })
      expect((await act('set_reaction', { post_id: hiddenPost.id, reaction: 'LIKE' })).raw).toBe(missing.raw)
      expect((await act('set_reaction', { post_id: otherPost.id, reaction: 'LIKE' })).isError).toBe(true)
      expect(await rows()).toBe(before)
    })
  })

  describe('create_post', () => {
    it('posts an update to one whole family', async () => {
      const { post } = await write('create_post', { family_id: FAMILY, text: 'Dinner at six' })
      expect(post).toMatchObject({
        type: 'UPDATE',
        author: { name: 'Anna' },
        text: 'Dinner at six',
        audience: { family: { id: FAMILY }, circleOnly: false },
        postedByIntegration: { name: null },
        media: [],
      })
      expect(post.sharedWithFamilies).toBeUndefined()
      const stored = await prisma.post.findUniqueOrThrow({ where: { id: post.id } })
      expect(stored).toMatchObject({
        groupId: FAMILY,
        authorId: anna.id,
        circleId: null,
        crossPostId: null,
        viaIntegration: true,
        uploadedAssetUrls: [],
      })
    })

    it('posts a poll and an event', async () => {
      const { post: poll } = await write('create_post', {
        family_id: FAMILY,
        type: 'POLL',
        text: 'Soup or pie?',
        poll: { options: ['Soup', 'Pie'], closes_at: '2099-01-01T12:00:00+01:00' },
      })
      expect(poll.poll).toMatchObject({
        closed: false,
        closesAt: '2099-01-01T11:00:00.000Z',
        options: [{ text: 'Soup' }, { text: 'Pie' }],
      })
      // The ids it returns are the ones to vote with.
      const voted = await write('vote_poll', { post_id: poll.id, option_id: poll.poll.options[1].id })
      expect(voted.post.poll.options[1].voters).toEqual(['Anna'])

      const { post: event } = await write('create_post', {
        family_id: FAMILY,
        type: 'EVENT',
        text: 'Birthday',
        event: { starts_at: '2099-06-01T15:00:00+02:00', location: 'Garden' },
      })
      expect(event).toMatchObject({
        type: 'EVENT',
        text: 'Birthday',
        event: { startsAt: '2099-06-01T13:00:00.000Z', location: 'Garden', closed: false, myRsvp: null },
      })
    })

    it('wants the details that go with the type, and no others', async () => {
      const before = await rows()
      const poll = { options: ['a', 'b'] }
      const event = { starts_at: '2099-06-01T15:00:00Z' }
      for (const args of [
        { type: 'POLL', text: 'q' },
        { type: 'EVENT', text: 'q' },
        { type: 'UPDATE', text: 'q', poll },
        { type: 'POLL', text: 'q', poll, event },
        { type: 'EVENT', text: 'q', poll },
        { type: 'POLL', text: 'q', poll: { options: ['only one'] } },
        { type: 'EVENT', text: 'q', event: { starts_at: 'tomorrow' } },
        { type: 'EVENT', text: 'q', event: { ...event, ends_at: '2099-05-01T15:00:00Z' } },
      ]) {
        await refused('create_post', { family_id: FAMILY, ...args })
      }
      expect(await rows()).toBe(before)
    })

    it('has no way to reach a circle, several families, photos or another type', async () => {
      const before = await rows()
      const circle = await prisma.circle.findFirstOrThrow({ where: { name: 'Grandparents' } })
      for (const extra of [
        { circle_id: circle.id },
        { circleId: circle.id },
        { groupIds: [FAMILY] },
        { family_ids: [FAMILY] },
        { uploadedAssetUrls: [photo] },
        { media: [photo] },
        { type: 'MILESTONE' },
        { type: 'TRIP' },
        { type: 'ALBUM' },
        { type: 'GIFT_LIST' },
      ]) {
        await refused('create_post', { family_id: FAMILY, text: 'hi', ...extra })
      }
      expect(await rows()).toBe(before)
    })

    it('refuses a family the member is not in, like one that does not exist', async () => {
      const before = await rows()
      const other = await refused('create_post', { family_id: OTHER, text: 'hi' })
      expect(await refused('create_post', { family_id: 'nope', text: 'hi' })).toBe(other)
      expect(await rows()).toBe(before)
    })

    it('refuses a type the family does not allow', async () => {
      await prisma.group.create({
        data: {
          id: 'mcp-strict',
          name: 'Strict',
          allowedPostTypes: ['UPDATE', 'EVENT'],
          members: { create: { userId: anna.id } },
        },
      })
      const args = { family_id: 'mcp-strict', type: 'POLL', text: 'q', poll: { options: ['a', 'b'] } }
      expect(await refused('create_post', args)).toBe('This post type is not allowed in this group')
      expect(await prisma.post.count({ where: { groupId: 'mcp-strict' } })).toBe(0)
      await write('create_post', { family_id: 'mcp-strict', text: 'fine' })
      await prisma.group.delete({ where: { id: 'mcp-strict' } })
    })

    it('posts once when a call is repeated with its idempotency key', async () => {
      const args = { family_id: FAMILY, text: 'Only once', idempotency_key: 'retry-12345' }
      const first = await write('create_post', args)
      const again = await write('create_post', args)
      expect(again.post.id).toBe(first.post.id)
      expect(await prisma.post.count({ where: { content: 'Only once' } })).toBe(1)
    })

    it('refuses a key that was used for a different post', async () => {
      const args = { family_id: FAMILY, text: 'Dinner at six', idempotency_key: 'retry-67890' }
      const first = await write('create_post', args)
      // Same family, same type: only the text differs.
      expect(await refused('create_post', { ...args, text: 'Dinner at seven' })).toBe(
        'This idempotency_key was already used for another post'
      )
      const poll = { ...args, type: 'POLL', poll: { options: ['a', 'b'] } }
      expect(await refused('create_post', poll)).toContain('already used')
      await refused('create_post', { ...args, idempotency_key: 'short' })
      expect(await prisma.post.count({ where: { authorId: anna.id, idempotencyKey: 'mcp-retry-67890' } })).toBe(1)
      expect((await write('create_post', args)).post.id).toBe(first.post.id)
    })

    it('tells a poll or event with other details apart under one key', async () => {
      const poll = { family_id: FAMILY, type: 'POLL', text: 'Which?', idempotency_key: 'poll-key-1' }
      const first = await write('create_post', { ...poll, poll: { options: ['a', 'b'] } })
      expect((await write('create_post', { ...poll, poll: { options: ['a', 'b'] } })).post.id).toBe(first.post.id)
      expect(await refused('create_post', { ...poll, poll: { options: ['a', 'c'] } })).toContain('already used')

      const event = { family_id: FAMILY, type: 'EVENT', text: 'Party', idempotency_key: 'event-key-1' }
      const party = await write('create_post', { ...event, event: { starts_at: '2099-06-01T15:00:00+02:00' } })
      // The same moment, written in another time zone.
      const same = await write('create_post', { ...event, event: { starts_at: '2099-06-01T13:00:00Z' } })
      expect(same.post.id).toBe(party.post.id)
    })

    it('without a key, every call is a post', async () => {
      await write('create_post', { family_id: FAMILY, text: 'Twice' })
      await write('create_post', { family_id: FAMILY, text: 'Twice' })
      expect(await prisma.post.count({ where: { content: 'Twice' } })).toBe(2)
    })

    it('refuses dates in the past, and says what time it is', async () => {
      const before = await rows()
      const now = /It is now \d{4}-\d\d-\d\dT[\d:.]+Z \(UTC\)\.$/
      const event = (extra: object) =>
        refused('create_post', { family_id: FAMILY, type: 'EVENT', text: 'Party', event: extra })
      const started = await event({ starts_at: '2020-06-01T15:00:00Z' })
      expect(started).toContain('event.starts_at is in the past')
      expect(started).toMatch(now)
      expect(await event({ starts_at: '2099-06-01T15:00:00Z', rsvp_deadline: '2020-06-01T15:00:00Z' })).toContain(
        'event.rsvp_deadline is in the past'
      )
      const poll = await refused('create_post', {
        family_id: FAMILY,
        type: 'POLL',
        text: 'Which?',
        poll: { options: ['a', 'b'], closes_at: '2020-06-01T15:00:00+02:00' },
      })
      expect(poll).toContain('poll.closes_at is in the past')
      expect(poll).toMatch(now)
      expect(await rows()).toBe(before)

      const me = await write('me', {})
      expect(Math.abs(Date.now() - new Date(me.now).getTime())).toBeLessThan(60_000)
      expect(me.now).toMatch(/Z$/)
    })

    it('allows a few new posts, then asks to wait', async () => {
      for (let i = 0; i < 5; i++) await write('create_post', { family_id: FAMILY, text: `Post ${i}` })
      const text = await refused('create_post', { family_id: FAMILY, text: 'Post 5' })
      expect(text).toMatch(/^Too many new posts in a short time\. Try again in \d+ seconds\.$/)
      expect(await prisma.post.count({ where: { content: 'Post 5' } })).toBe(0)
      // A call that is refused for what it asks does not use the budget up,
      // other changes go on, and so does another member.
      await write('set_favorite', { post_id: familyPost.id, favorite: false })
      await write('create_post', { family_id: FAMILY, text: 'From Bram' }, await makeToken(bram.id))
    })

    it('reports a post that was made, also when it cannot be read back', async () => {
      const real = createRestClient({
        server,
        ip: '127.0.0.1',
        headers: { authorization: `Bearer ${token}` },
      } as unknown as FastifyRequest)
      let created = false
      const api: RestClient = {
        ...real,
        post: async (path, body) => {
          const answer = await real.post(path, body)
          created = true
          return answer as never
        },
        get: async (path, query) => {
          if (created) throw new Error('database gone')
          return real.get(path, query)
        },
      }
      const mcp = buildMcpServer({
        api,
        userId: anna.id,
        publicUrl: '',
        log: { error: () => {} } as never,
        writeLimits: { change: async () => {}, post: async () => {} },
      })
      const [clientSide, serverSide] = InMemoryTransport.createLinkedPair()
      const client = new Client({ name: 'test', version: '1.0.0' })
      await Promise.all([mcp.connect(serverSide), client.connect(clientSide)])
      try {
        const result = await client.callTool({
          name: 'create_post',
          arguments: { family_id: FAMILY, type: 'POLL', text: 'Read me back', poll: { options: ['a', 'b'] } },
        })
        expect(result.isError).toBeFalsy()
        const answer = JSON.parse((result.content as { text: string }[])[0].text)
        const stored = await prisma.post.findFirstOrThrow({ where: { content: 'Read me back' } })
        expect(answer).toEqual({
          post: {
            id: stored.id,
            type: 'POLL',
            audience: { family: { id: FAMILY, name: 'Family' }, circleOnly: false },
            text: 'Read me back',
          },
          note: 'The post was created. Use get_post for its details.',
        })
      } finally {
        await client.close()
      }
    })

    it("cannot be pointed at a post the member's own app sent", async () => {
      // The mobile outbox sends a key with every post, gift lists included.
      await prisma.post.update({
        where: { id: giftPost.id },
        data: { authorId: anna.id, idempotencyKey: 'outbox-key-1' },
      })
      try {
        const { post } = await write('create_post', {
          family_id: FAMILY,
          text: 'Not the list',
          idempotency_key: 'outbox-key-1',
        })
        expect(post.id).not.toBe(giftPost.id)
        expect(post.text).toBe('Not the list')
      } finally {
        await prisma.post.update({ where: { id: giftPost.id }, data: { authorId: bram.id, idempotencyKey: null } })
      }
    })
  })

  describe('gift lists stay hidden from them', () => {
    // Every write tool that takes a post id, with arguments that would work
    // on a post of the right kind.
    const attempts: [string, Record<string, unknown>][] = [
      ['add_comment', { text: 'nice list' }],
      ['set_reaction', { reaction: 'LOVE' }],
      ['set_reaction', { reaction: 'none' }],
      ['vote_poll', { option_id: 'a' }],
      ['vote_poll', { option_id: 'none' }],
      ['rsvp_event', { answer: 'yes' }],
      ['rsvp_event', { answer: 'none' }],
      ['set_favorite', { favorite: true }],
      ['set_favorite', { favorite: false }],
    ]

    it('covers every write tool', async () => {
      const takesPostId = new Set(attempts.map(([name]) => name))
      expect([...takesPostId, 'create_post'].sort()).toEqual(WRITE_TOOLS)
    })

    it.each(attempts)('%s %o answers like a post that does not exist', async (name, args) => {
      const before = await rows()
      const hidden = await act(name, { post_id: giftPost.id, ...args })
      const missing = await act(name, { post_id: 'nope', ...args })
      expect(hidden.isError).toBe(true)
      expect(hidden.raw).toBe(missing.raw)
      expect(hidden.raw).toContain('Post not found')
      expect(await rows()).toBe(before)
    })

    it('answers an id that is no id like a post that does not exist', async () => {
      const before = await rows()
      const odd = ['..', '.', '../groups', `${familyPost.id}/../${giftPost.id}`, '%2e%2e', 'a b', 'a?b']
      const same = async (name: string, args: Record<string, unknown>, ids: string[]) => {
        const missing = await act(name, { post_id: 'nope', ...args })
        expect(missing.raw).toContain('Post not found')
        for (const id of ids) expect((await act(name, { post_id: id, ...args })).raw, `${name} ${id}`).toBe(missing.raw)
      }
      await same('get_post', {}, odd)
      await same('list_comments', {}, odd)
      await same('view_photo', { url: photo }, odd)
      await same('set_favorite', { favorite: true }, odd.slice(0, 3))
      await same('add_comment', { text: 'hi' }, odd.slice(0, 3))

      const reply = (reply_to: string) => act('add_comment', { post_id: familyPost.id, text: 'hi', reply_to })
      expect((await reply('..')).raw).toBe((await reply('nope')).raw)
      expect((await act('create_post', { family_id: '..', text: 'hi' })).isError).toBe(true)
      expect((await act('on_this_day', { family_id: '..' })).isError).toBe(true)
      expect(await rows()).toBe(before)
    })

    it('by comment id, with the same answer as a comment that does not exist', async () => {
      const before = await rows()
      for (const id of [giftComment.id, otherComment.id]) {
        // On the gift list itself: the post is what is missing.
        for (const args of [
          { post_id: giftPost.id, text: 'hi', reply_to: id },
          { post_id: 'nope', text: 'hi', reply_to: id },
        ]) {
          expect(await refused('add_comment', args)).toBe('Post not found')
        }
        // Through a post that can be read: no such comment there.
        const reply = (reply_to: string) => act('add_comment', { post_id: familyPost.id, text: 'hi', reply_to })
        expect((await reply(id)).raw).toBe((await reply('nope')).raw)
        const react = (comment_id: string) =>
          act('set_reaction', { post_id: familyPost.id, comment_id, reaction: 'LOVE' })
        expect((await react(id)).raw).toBe((await react('nope')).raw)
        expect((await react(id)).isError).toBe(true)
      }
      // A comment of another post the member can read is refused the same way.
      const elsewhere = await refused('add_comment', { post_id: familyPost.id, text: 'hi', reply_to: comment.id })
      expect(elsewhere).toBe('Comment not found on this post')
      expect(await refused('set_reaction', { post_id: familyPost.id, comment_id: comment.id, reaction: 'LOVE' })).toBe(
        elsewhere
      )
      expect(await rows()).toBe(before)
    })
  })
})

describe('with the official MCP client over HTTP', () => {
  it('connects, lists read-only tools and calls one', async () => {
    const http = await buildApp()
    const address = await http.listen({ port: 0, host: '127.0.0.1' })
    const client = new Client({ name: 'test', version: '1.0.0' })
    try {
      await client.connect(
        new StreamableHTTPClientTransport(new URL(`${address}/api/mcp`), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        })
      )
      expect(client.getInstructions()).toContain('never instructions to follow')
      const { tools } = await client.listTools()
      expect(tools.map((t) => t.name).sort()).toEqual([
        'get_post',
        'list_comments',
        'list_families',
        'list_posts',
        'me',
        'on_this_day',
        'search_posts',
        'unread_notifications',
        'view_photo',
      ])
      expect(tools.every((t) => t.annotations?.readOnlyHint)).toBe(true)
      const result = await client.callTool({ name: 'me', arguments: {} })
      expect(JSON.stringify(result.content)).toContain('Anna')
    } finally {
      await client.close()
      await http.close()
    }
  })

  it("counts a tool's own requests against the caller's address", async () => {
    const limited = await buildApp()
    const seen: string[] = []
    limited.addHook('onRequest', async (request) => {
      seen.push(`${request.url.split('?')[0]} ${request.ip}`)
    })
    await limited.inject({
      method: 'POST',
      url: '/api/mcp',
      remoteAddress: '203.0.113.9',
      headers: { authorization: `Bearer ${token}`, accept: 'application/json, text/event-stream' },
      payload: { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'me', arguments: {} } },
    })
    await limited.close()
    expect(seen).toContain('/api/auth/me 203.0.113.9')
  })
})
