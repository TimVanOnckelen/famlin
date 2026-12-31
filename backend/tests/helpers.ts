import { vi, expect } from 'vitest'
import { invalidateUploadCache } from '../src/services/uploads.js'
import type { FastifyInstance } from 'fastify'
import bcrypt from 'bcryptjs'
import { buildApp } from '../src/app.js'
import { prisma } from '../src/db.js'
import { createHmac } from 'node:crypto'
import { config } from '../src/config.js'

export async function buildTestApp() {
  const app = await buildApp()
  await app.ready()
  return app
}

let counter = 0
function unique(prefix: string) {
  counter += 1
  return `${prefix}-${Date.now()}-${counter}`
}

export async function createUser(
  overrides: Partial<{ email: string; name: string; isAdmin: boolean; password: string; tokenVersion: number }> = {}
) {
  const passwordHash = overrides.password ? await bcrypt.hash(overrides.password, 4) : undefined

  return prisma.user.create({
    data: {
      email: overrides.email ?? `${unique('user')}@example.com`,
      name: overrides.name ?? 'Test User',
      isAdmin: overrides.isAdmin ?? false,
      passwordHash,
      tokenVersion: overrides.tokenVersion ?? 0,
    },
  })
}

export function authHeader(user: { id: string; email: string; name: string; isAdmin: boolean; tokenVersion?: number }) {
  const token = signSessionTokenSync({
    id: user.id,
    email: user.email,
    name: user.name,
    isAdmin: user.isAdmin,
    tokenVersion: user.tokenVersion ?? 0,
  })
  return { authorization: `Bearer ${token}` }
}

// A session token in the format createUserToken() issues (HS256, 30 days),
// signed here with node:crypto so authHeader() stays synchronous: the real
// signer is async. The server still verifies it the normal way.
function signSessionTokenSync(claims: Record<string, unknown>): string {
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const body = `${encode({ alg: 'HS256', typ: 'JWT' })}.${encode({ ...claims, iat: now, exp: now + 30 * 24 * 3600 })}`
  return `${body}.${createHmac('sha256', config.JWT_SECRET).update(body).digest('base64url')}`
}

export async function createGroup(overrides: Partial<{ name: string; description: string }> = {}) {
  return prisma.group.create({
    data: {
      name: overrides.name ?? unique('Group'),
      description: overrides.description,
    },
  })
}

export async function addMember(groupId: string, userId: string) {
  return prisma.groupMember.create({ data: { groupId, userId } })
}

export async function createGroupWithMember(user: { id: string }, overrides?: Partial<{ name: string }>) {
  const group = await createGroup(overrides)
  await addMember(group.id, user.id)
  return group
}

export async function createPost(
  overrides: { groupId: string; authorId: string } & Partial<{ content: string; uploadedAssetUrls: string[] }>
) {
  return prisma.post.create({
    data: {
      groupId: overrides.groupId,
      authorId: overrides.authorId,
      content: overrides.content ?? 'Hello world',
      uploadedAssetUrls: overrides.uploadedAssetUrls ?? [],
    },
  })
}

export async function createComment(
  overrides: { postId: string; authorId: string } & Partial<{
    content: string
    parentId: string
    assetUrl: string
    attachmentUrl: string
  }>
) {
  return prisma.comment.create({
    data: {
      postId: overrides.postId,
      authorId: overrides.authorId,
      content: overrides.content ?? 'A comment',
      parentId: overrides.parentId,
      assetUrl: overrides.assetUrl,
      attachmentUrl: overrides.attachmentUrl,
    },
  })
}

export async function waitForUploadReady(app: FastifyInstance, url: string, user: Parameters<typeof authHeader>[0]) {
  const assetKey = url.split('/').pop()!.split('.')[0]
  await vi.waitFor(
    async () => {
      const response = await app.inject({
        method: 'GET',
        url: `/api/uploads/status/${assetKey}`,
        headers: authHeader(user),
      })
      expect(response.statusCode).toBe(200)
      expect(response.json().status).toBe('ready')
    },
    { timeout: 10000, interval: 250 }
  )
  invalidateUploadCache([assetKey])
}
