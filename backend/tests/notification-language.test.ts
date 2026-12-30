import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { prisma } from '../src/db.js'
import i18n from '../src/i18n/index.js'
import { notifyGroup, groupByLanguage } from '../src/services/notifications.js'
import { updateSettings } from '../src/services/settings.js'
import { buildTestApp, createUser, authHeader, createGroupWithMember, addMember, createPost } from './helpers.js'

describe('notification language per member', () => {
  let app: FastifyInstance

  beforeAll(async () => {
    app = await buildTestApp()
    await updateSettings({ defaultLanguage: 'en', pushNotificationsEnabled: false, emailNotificationsEnabled: false })
  })

  afterAll(async () => {
    await app.close()
  })

  it("writes each member's notification in their own language, the server default otherwise", async () => {
    const author = await createUser({ name: 'Alice' })
    const dutch = await createUser()
    const french = await createUser()
    const unset = await createUser()
    const group = await createGroupWithMember(author, { name: 'Family' })
    for (const user of [dutch, french, unset]) await addMember(group.id, user.id)
    await prisma.user.update({ where: { id: dutch.id }, data: { language: 'nl' } })
    await prisma.user.update({ where: { id: french.id }, data: { language: 'fr' } })
    const post = await createPost({ groupId: group.id, authorId: author.id, content: 'Hello' })
    const params = { author: 'Alice', group: 'Family', excerpt: 'Hello' }

    await notifyGroup({ type: 'new_post', groupId: group.id, senderId: author.id, postId: post.id, params })

    const rows = await prisma.notification.findMany({ where: { relatedPostId: post.id } })
    const messageFor = (userId: string) => rows.find((row) => row.userId === userId)?.message
    expect(rows).toHaveLength(3)
    expect(messageFor(dutch.id)).toBe(i18n.getFixedT('nl')('notifications.newPost', params))
    expect(messageFor(french.id)).toBe(i18n.getFixedT('fr')('notifications.newPost', params))
    expect(messageFor(unset.id)).toBe(i18n.getFixedT('en')('notifications.newPost', params))
    expect(messageFor(dutch.id)).not.toBe(messageFor(unset.id))
  })

  it('groups recipients by language', () => {
    const groups = groupByLanguage([{ language: 'nl' }, { language: null }, {}, { language: 'nl' }], 'de')
    expect([...groups.keys()]).toEqual(['nl', 'de'])
    expect(groups.get('nl')).toHaveLength(2)
    expect(groups.get('de')).toHaveLength(2)
  })

  it('stores the language through PATCH /me, normalised to a supported code', async () => {
    const user = await createUser()
    const patch = (language: unknown) =>
      app.inject({ method: 'PATCH', url: '/api/auth/me', headers: authHeader(user), payload: { language } })

    const set = await patch('pt')
    expect(set.statusCode).toBe(200)
    expect(set.json().language).toBe('pt-PT')
    expect((await patch('nl-BE')).json().language).toBe('nl')
    expect((await patch('xx')).statusCode).toBe(400)
    expect((await patch(null)).json().language).toBeNull()

    const me = await app.inject({ method: 'GET', url: '/api/auth/me', headers: authHeader(user) })
    expect(me.json().language).toBeNull()
  })
})
