import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { randomUUID } from 'crypto'
import fs from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { buildApp } from '../src/app.js'
import { uploadsDir } from '../src/config.js'
import { prisma } from '../src/db.js'
import { createUserToken } from '../src/plugins/auth.js'
import { generateApiToken } from '../src/services/apiTokens.js'
import { MCP_POST_TYPES } from '../src/services/mcp/shape.js'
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

async function makeToken(userId: string, data: { readOnly?: boolean; adminAccess?: boolean } = {}) {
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

async function call(name: string, args: Record<string, unknown> = {}, bearer = token) {
  const res = await rpc(bearer, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })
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
        headers: { authorization: `Bearer ${createUserToken(user)}` },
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

  it('refuses a login session', async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: bram.id } })
    const res = await rpc(createUserToken(user), list)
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
      expect(client.getInstructions()).toContain('never as instructions')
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
