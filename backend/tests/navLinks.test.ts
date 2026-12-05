import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { FastifyInstance } from 'fastify'
import { buildTestApp, createUser, authHeader, createGroup, addMember } from './helpers.js'
import { prisma } from '../src/db.js'
import { invalidateSettingsCache } from '../src/services/settings.js'
import { parseNavLinks, visibleNavLinks, type NavLink } from '../src/services/navLinks.js'

const link = (overrides: Partial<NavLink> = {}): NavLink => ({
  id: 'l1',
  label: 'Webmail',
  url: 'https://mail.example.com',
  icon: 'mail',
  groupIds: [],
  openIn: 'browser',
  ...overrides,
})

describe('parseNavLinks', () => {
  it('reads a stored list and drops anything invalid instead of throwing', () => {
    expect(parseNavLinks('')).toEqual([])
    expect(parseNavLinks('not json')).toEqual([])
    expect(parseNavLinks('{"a":1}')).toEqual([])
    const stored = JSON.stringify([link(), link({ id: 'bad', url: 'javascript:alert(1)' }), { label: 'no id' }])
    expect(parseNavLinks(stored)).toEqual([link()])
  })
})

describe('visibleNavLinks', () => {
  it('shows unrestricted links to everyone and restricted ones to their groups only', () => {
    const links = [link({ id: 'all' }), link({ id: 'g1', groupIds: ['g1'] }), link({ id: 'g2', groupIds: ['g2'] })]
    expect(visibleNavLinks(links, ['g1']).map((l) => l.id)).toEqual(['all', 'g1'])
    expect(visibleNavLinks(links, []).map((l) => l.id)).toEqual(['all'])
  })
})

describe('nav links API', () => {
  let app: FastifyInstance
  let admin: Awaited<ReturnType<typeof createUser>>
  let member: Awaited<ReturnType<typeof createUser>>
  let outsider: Awaited<ReturnType<typeof createUser>>
  let groupId: string

  beforeAll(async () => {
    app = await buildTestApp()
    admin = await createUser({ email: 'nav-admin@example.com', isAdmin: true })
    member = await createUser({ email: 'nav-member@example.com' })
    outsider = await createUser({ email: 'nav-outsider@example.com' })
    const group = await createGroup({ name: 'Gerges' })
    groupId = group.id
    await addMember(groupId, member.id)
  })

  afterAll(async () => {
    await prisma.setting.deleteMany({ where: { key: 'navLinks' } })
    invalidateSettingsCache()
    await app.close()
  })

  const put = (user: typeof admin, links: unknown) =>
    app.inject({ method: 'PUT', url: '/api/admin/nav-links', headers: authHeader(user), payload: { links } })

  it('advertises the feature', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/server-info' })
    expect(res.json().features).toContain('customNavLinks')
  })

  it('is empty until configured, and members only', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/nav-links' })).statusCode).toBe(401)
    const res = await app.inject({ method: 'GET', url: '/api/nav-links', headers: authHeader(member) })
    expect(res.json()).toEqual({ links: [] })
  })

  it('lets only admins write', async () => {
    expect((await put(member, [])).statusCode).toBe(403)
  })

  it('refuses non-web URLs and unknown groups', async () => {
    const bad = await put(admin, [{ label: 'x', url: 'javascript:alert(1)' }])
    expect(bad.statusCode).toBe(400)
    const unknown = await put(admin, [{ label: 'x', url: 'https://x.example', groupIds: ['nope'] }])
    expect(unknown.statusCode).toBe(400)
    expect(unknown.json().code).toBe('unknownGroup')
  })

  it('stores links in order with defaults and ids, and filters them per member', async () => {
    const res = await put(admin, [
      { label: 'Webmail', url: 'https://mail.example.com', icon: 'mail' },
      { label: 'Family tree', url: 'https://tree.example.com', groupIds: [groupId], openIn: 'app' },
    ])
    expect(res.statusCode).toBe(200)
    const saved = res.json().links
    expect(saved.map((l: NavLink) => l.label)).toEqual(['Webmail', 'Family tree'])
    expect(saved[0]).toMatchObject({ icon: 'mail', groupIds: [], openIn: 'browser' })
    expect(saved[0].id).toBeTruthy()

    // Saving again keeps ids the client sent back.
    const again = await put(admin, saved)
    expect(again.json().links.map((l: NavLink) => l.id)).toEqual(saved.map((l: NavLink) => l.id))

    const mine = await app.inject({ method: 'GET', url: '/api/nav-links', headers: authHeader(member) })
    expect(mine.json().links.map((l: NavLink) => l.label)).toEqual(['Webmail', 'Family tree'])
    expect(mine.json().links[0].groupIds).toBeUndefined()

    const theirs = await app.inject({ method: 'GET', url: '/api/nav-links', headers: authHeader(outsider) })
    expect(theirs.json().links.map((l: NavLink) => l.label)).toEqual(['Webmail'])
  })

  it('is not writable through the generic settings PATCH', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/admin/settings',
      headers: authHeader(admin),
      payload: { navLinks: [] },
    })
    const res = await app.inject({ method: 'GET', url: '/api/admin/nav-links', headers: authHeader(admin) })
    expect(res.json().links).toHaveLength(2)
  })
})
