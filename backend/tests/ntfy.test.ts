import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import { ntfyChannel } from '../src/services/notificationChannels/ntfy.js'
import { notifyGroup } from '../src/services/notifications.js'
import type { Recipient } from '../src/services/notificationChannels/types.js'
import { getAllSettings, redactSettings, updateSettings } from '../src/services/settings.js'
import { addMember, authHeader, buildTestApp, createGroupWithMember, createPost, createUser } from './helpers.js'

// Only ntfy publishes are intercepted; anything else still fails loudly.
const fetchMock = vi.fn<typeof fetch>()

function recipient(overrides: Partial<Recipient> = {}): Recipient {
  return {
    id: 'r1',
    email: 'r1@example.com',
    emailOnNewPost: false,
    emailOnNewComment: false,
    emailOnNewLike: false,
    pushOnNewPost: true,
    pushOnNewComment: true,
    pushOnNewLike: true,
    pushOnChitchat: true,
    pushOnStory: false,
    pushOnGiftList: true,
    ntfyTopic: 'famlin-topic-1',
    ...overrides,
  }
}

function publishedBodies() {
  return fetchMock.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
}

beforeEach(async () => {
  // Settings persist between tests of one file (truncation is per file).
  await updateSettings({
    ntfyEnabled: false,
    ntfyServerUrl: '',
    ntfyAccessToken: '',
    publicUrl: '',
    pushNotificationsEnabled: true,
  })
  fetchMock.mockReset()
  fetchMock.mockResolvedValue(new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('ntfy channel', () => {
  it('is off by default and defaults to the public ntfy.sh server', async () => {
    const settings = await getAllSettings()
    expect(settings.ntfyEnabled).toBe(false)
    expect(settings.ntfyServerUrl).toBe('https://ntfy.sh')
    expect(ntfyChannel.isEnabled(settings)).toBe(false)
    await updateSettings({ ntfyEnabled: true })
    expect(ntfyChannel.isEnabled(await getAllSettings())).toBe(true)
  })

  it('follows the push preferences and needs a topic', () => {
    expect(ntfyChannel.wants(recipient(), 'new_post')).toBe(true)
    expect(ntfyChannel.wants(recipient({ ntfyTopic: null }), 'new_post')).toBe(false)
    expect(ntfyChannel.wants(recipient({ pushOnNewPost: false }), 'new_post')).toBe(false)
    expect(ntfyChannel.wants(recipient(), 'new_story')).toBe(false)
  })

  it("publishes to the admin's server with the access token and a click link", async () => {
    const author = await createUser()
    const group = await createGroupWithMember(author)
    const post = await createPost({ groupId: group.id, authorId: author.id })
    await updateSettings({
      ntfyEnabled: true,
      ntfyServerUrl: 'https://ntfy.example.com/',
      ntfyAccessToken: 'tk_secret',
      publicUrl: 'https://famlin.example.com',
    })

    await ntfyChannel.send({
      type: 'new_post',
      recipients: [recipient(), recipient({ id: 'r2', ntfyTopic: 'famlin-topic-2' })],
      message: 'Grandma shared a post',
      settings: await getAllSettings(),
      postId: post.id,
    })

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://ntfy.example.com/')
    expect((init?.headers as Record<string, string>).Authorization).toBe('Bearer tk_secret')
    expect(publishedBodies()).toEqual([
      {
        topic: 'famlin-topic-1',
        title: 'Famlin',
        message: 'Grandma shared a post',
        click: `https://famlin.example.com/posts/${post.id}`,
      },
      expect.objectContaining({ topic: 'famlin-topic-2' }),
    ])
  })

  it('never throws when the ntfy server fails', async () => {
    fetchMock.mockRejectedValue(new Error('ECONNREFUSED'))
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await updateSettings({ ntfyEnabled: true })
    await expect(
      ntfyChannel.send({
        type: 'new_comment',
        recipients: [recipient()],
        message: 'x',
        settings: await getAllSettings(),
        postId: null,
      })
    ).resolves.toBeUndefined()
    // The topic reads the messages on a public server: never logged.
    expect(error.mock.calls.flat().join(' ')).not.toContain('famlin-topic-1')
    error.mockRestore()
  })

  it('reaches group members through notify() only when enabled', async () => {
    const author = await createUser()
    const member = await createUser()
    const group = await createGroupWithMember(author)
    await addMember(group.id, member.id)
    await prisma.user.update({ where: { id: member.id }, data: { ntfyTopic: 'famlin-member' } })
    const post = await createPost({ groupId: group.id, authorId: author.id, content: 'Hello' })
    const notifyNewPost = () =>
      notifyGroup({
        type: 'new_post',
        groupId: group.id,
        senderId: author.id,
        postId: post.id,
        params: { author: author.name, group: group.name, excerpt: 'Hello' },
      })

    await notifyNewPost()
    expect(fetchMock).not.toHaveBeenCalled()

    await updateSettings({ ntfyEnabled: true, pushNotificationsEnabled: false })
    await notifyNewPost()
    expect(publishedBodies()).toEqual([expect.objectContaining({ topic: 'famlin-member' })])
  })

  it('keeps the access token write-only, and drops it when the server changes', async () => {
    const admin = await createUser({ isAdmin: true })
    const app = await buildTestApp()
    try {
      await updateSettings({ ntfyServerUrl: 'https://ntfy.example.com', ntfyAccessToken: 'tk_secret' })
      expect(redactSettings(await getAllSettings())).toMatchObject({ ntfyAccessToken: '', ntfyAccessTokenSet: true })
      const res = await app.inject({
        method: 'PATCH',
        url: '/api/admin/settings',
        headers: authHeader(admin),
        payload: { ntfyServerUrl: 'https://evil.example.com' },
      })
      expect(res.statusCode).toBe(200)
      expect(res.json()).toMatchObject({ ntfyAccessToken: '', ntfyAccessTokenSet: false })
      expect((await getAllSettings()).ntfyAccessToken).toBe('')

      const bad = await app.inject({
        method: 'PATCH',
        url: '/api/admin/settings',
        headers: authHeader(admin),
        payload: { ntfyServerUrl: 'ftp://ntfy.example.com' },
      })
      expect(bad.statusCode).toBe(400)
    } finally {
      await app.close()
    }
  })
})

describe('member ntfy routes', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildTestApp()
  })

  afterAll(async () => {
    await app.close()
  })

  it('sets and clears the topic through PATCH /api/auth/me, validating it', async () => {
    const user = await createUser()
    const set = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: authHeader(user),
      payload: { ntfyTopic: 'famlin-AbC_123' },
    })
    expect(set.statusCode).toBe(200)
    expect(set.json().ntfyTopic).toBe('famlin-AbC_123')

    const invalid = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: authHeader(user),
      payload: { ntfyTopic: 'has spaces/and slashes' },
    })
    expect(invalid.statusCode).toBe(400)

    const cleared = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: authHeader(user),
      payload: { ntfyTopic: null },
    })
    expect(cleared.json().ntfyTopic).toBeNull()
  })

  it('refuses a topic change through an API token', async () => {
    const user = await createUser()
    const created = await app.inject({
      method: 'POST',
      url: '/api/api-tokens',
      headers: authHeader(user),
      payload: { name: 'script' },
    })
    const res = await app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${created.json().token}` },
      payload: { ntfyTopic: 'attacker-topic' },
    })
    expect(res.statusCode).toBe(403)
    expect((await prisma.user.findUniqueOrThrow({ where: { id: user.id } })).ntfyTopic).toBeNull()
  })

  it('reports the config, with the server address only while enabled', async () => {
    const user = await createUser()
    await prisma.user.update({ where: { id: user.id }, data: { ntfyTopic: 'famlin-mine' } })
    const get = () => app.inject({ method: 'GET', url: '/api/notifications/ntfy', headers: authHeader(user) })

    expect((await get()).json()).toEqual({ enabled: false, serverUrl: null })
    await updateSettings({ ntfyEnabled: true, ntfyServerUrl: 'https://ntfy.example.com' })
    expect((await get()).json()).toEqual({ enabled: true, serverUrl: 'https://ntfy.example.com' })

    const anonymous = await app.inject({ method: 'GET', url: '/api/notifications/ntfy' })
    expect(anonymous.statusCode).toBe(401)
  })

  it("sends a test notification to the caller's own topic", async () => {
    const user = await createUser()
    const test = () => app.inject({ method: 'POST', url: '/api/notifications/ntfy/test', headers: authHeader(user) })

    expect((await test()).json().code).toBe('ntfyDisabled')
    await updateSettings({ ntfyEnabled: true })
    expect((await test()).json().code).toBe('ntfyTopicMissing')

    await prisma.user.update({ where: { id: user.id }, data: { ntfyTopic: 'famlin-mine' } })
    const ok = await test()
    expect(ok.statusCode).toBe(200)
    expect(publishedBodies()).toEqual([expect.objectContaining({ topic: 'famlin-mine', title: 'Famlin' })])

    fetchMock.mockResolvedValue(new Response('forbidden', { status: 403 }))
    const rejected = await test()
    expect(rejected.statusCode).toBe(502)
    expect(rejected.json().code).toBe('ntfyRejected')
  })
})
