import { describe, it, expect, beforeEach } from 'vitest'
import { randomUUID } from 'crypto'
import { prisma } from '../src/db.js'
import { canReadUpload, invalidateUploadCache } from '../src/services/uploads.js'
import { runUploadScopeBackfill, scopeForReferences } from '../src/services/uploadScopeBackfill.js'
import { createUser, createGroup, addMember, createPost, createComment } from './helpers.js'

// Issue #184 step 5a: uploads still on the legacy readable-by-anyone path
// (no Upload row, or a row bound before group scoping) get the audience of
// the content that uses them — never narrower, so nobody loses a photo.

const path = () => `/uploads/${randomUUID()}.jpg`

describe('scopeForReferences', () => {
  it('makes anything used as an avatar server-wide', () => {
    expect(scopeForReferences([{ kind: 'group', groupId: 'g1', circleId: 'c1' }, { kind: 'server' }])).toEqual({
      serverWide: true,
    })
  })

  it('keeps a file used inside one circle private to that circle', () => {
    expect(
      scopeForReferences([
        { kind: 'group', groupId: 'g1', circleId: 'c1' },
        { kind: 'group', groupId: 'g1', circleId: 'c1' },
      ])
    ).toEqual({ groupIds: ['g1'], circleId: 'c1' })
  })

  it('falls back to the families when a file spans a circle and its family', () => {
    expect(
      scopeForReferences([
        { kind: 'group', groupId: 'g1', circleId: 'c1' },
        { kind: 'group', groupId: 'g1', circleId: null },
      ])
    ).toEqual({ groupIds: ['g1'], circleId: null })
  })

  it('unions every family that uses a file', () => {
    expect(
      scopeForReferences([
        { kind: 'group', groupId: 'g2', circleId: null },
        { kind: 'group', groupId: 'g1', circleId: 'c1' },
      ])
    ).toEqual({ groupIds: ['g1', 'g2'], circleId: null })
  })

  it('refuses to guess when a private conversation shares a file with anything else', () => {
    expect(
      scopeForReferences([
        { kind: 'conversation', conversationId: 'dm1', participantUserIds: ['a', 'b'] },
        { kind: 'group', groupId: 'g1', circleId: null },
      ])
    ).toBeNull()
  })

  it('scopes a private conversation attachment to its participants', () => {
    expect(
      scopeForReferences([{ kind: 'conversation', conversationId: 'dm1', participantUserIds: ['b', 'a'] }])
    ).toEqual({ chatConversationId: 'dm1', participantUserIds: ['a', 'b'] })
  })
})

describe('runUploadScopeBackfill', () => {
  beforeEach(() => invalidateUploadCache())

  it('scopes legacy uploads to the content that uses them', async () => {
    const author = await createUser({ name: 'Author' })
    const relative = await createUser({ name: 'Relative' })
    const inner = await createUser({ name: 'Inner circle' })
    const stranger = await createUser({ name: 'Stranger' })
    const family = await createGroup()
    const otherFamily = await createGroup()
    for (const user of [author, relative, inner]) await addMember(family.id, user.id)
    await addMember(otherFamily.id, stranger.id)
    const circle = await prisma.circle.create({
      data: { groupId: family.id, name: 'Inner', members: { create: [{ userId: author.id }, { userId: inner.id }] } },
    })

    const familyPhoto = path()
    const circlePhoto = path()
    const commentPhoto = path()
    const avatar = path()
    const legacyBound = path()
    const orphan = path()
    const draft = path()

    const post = await createPost({ groupId: family.id, authorId: author.id, uploadedAssetUrls: [familyPhoto] })
    await prisma.post.create({
      data: { groupId: family.id, circleId: circle.id, authorId: author.id, uploadedAssetUrls: [circlePhoto] },
    })
    await createComment({ postId: post.id, authorId: relative.id, attachmentUrl: commentPhoto })
    await prisma.user.update({ where: { id: relative.id }, data: { avatarUrl: avatar } })
    await prisma.post.create({
      data: { groupId: family.id, authorId: author.id, typeData: { coverPhotoUrl: legacyBound } },
    })
    const legacyKey = legacyBound.slice('/uploads/'.length, -'.jpg'.length)
    await prisma.upload.create({ data: { assetKey: legacyKey, uploaderId: author.id, bound: true } })
    // An unattached composer draft stays the uploader's own, even if some
    // content happens to reference it.
    const draftKey = draft.slice('/uploads/'.length, -'.jpg'.length)
    await prisma.upload.create({ data: { assetKey: draftKey, uploaderId: author.id } })
    await createPost({ groupId: otherFamily.id, authorId: stranger.id, uploadedAssetUrls: [draft] })

    // Before: everything legacy is readable by a stranger.
    expect(await canReadUpload(familyPhoto, stranger.id)).toBe(true)
    expect(await canReadUpload(legacyBound, stranger.id)).toBe(true)

    const result = await runUploadScopeBackfill()
    expect(result).toEqual({ created: 4, scoped: 1, ambiguous: 0 })

    expect(await canReadUpload(familyPhoto, relative.id)).toBe(true)
    expect(await canReadUpload(familyPhoto, stranger.id)).toBe(false)
    expect(await canReadUpload(circlePhoto, inner.id)).toBe(true)
    expect(await canReadUpload(circlePhoto, relative.id)).toBe(false)
    expect(await canReadUpload(commentPhoto, relative.id)).toBe(true)
    expect(await canReadUpload(commentPhoto, stranger.id)).toBe(false)
    expect(await canReadUpload(avatar, stranger.id)).toBe(true)
    expect(await canReadUpload(legacyBound, relative.id)).toBe(true)
    expect(await canReadUpload(legacyBound, stranger.id)).toBe(false)
    // Untouched: no audience to derive, or not legacy at all.
    expect(await canReadUpload(orphan, stranger.id)).toBe(true)
    expect(await canReadUpload(draft, stranger.id)).toBe(false)
    expect((await prisma.upload.findUnique({ where: { assetKey: draftKey } }))?.bound).toBe(false)

    const created = await prisma.upload.findUnique({
      where: { assetKey: commentPhoto.slice('/uploads/'.length, -'.jpg'.length) },
    })
    expect(created).toMatchObject({ uploaderId: relative.id, bound: true, groupIds: [family.id], circleId: null })

    // Idempotent.
    expect(await runUploadScopeBackfill()).toEqual({ created: 0, scoped: 0, ambiguous: 0 })
  })

  it('leaves a file shared between a private conversation and a family alone', async () => {
    const alice = await createUser({ name: 'Alice' })
    const bob = await createUser({ name: 'Bob' })
    const family = await createGroup()
    await addMember(family.id, alice.id)
    await addMember(family.id, bob.id)
    const shared = path()
    await createPost({ groupId: family.id, authorId: alice.id, uploadedAssetUrls: [shared] })
    const conversation = await prisma.chatConversation.create({
      data: {
        kind: 'PRIVATE',
        participantKey: [alice.id, bob.id].sort().join(':'),
        participants: { create: [{ userId: alice.id }, { userId: bob.id }] },
      },
    })
    await prisma.chatMessage.create({
      data: { conversationId: conversation.id, authorId: alice.id, attachmentUrl: shared },
    })

    expect(await runUploadScopeBackfill()).toEqual({ created: 0, scoped: 0, ambiguous: 1 })
    const key = shared.slice('/uploads/'.length, -'.jpg'.length)
    expect(await prisma.upload.findUnique({ where: { assetKey: key } })).toBeNull()
    expect(await canReadUpload(shared, alice.id)).toBe(true)
  })
})
