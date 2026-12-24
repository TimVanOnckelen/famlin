import { describe, it, expect } from 'vitest'
import fs from 'fs'
import { prisma } from '../src/db.js'
import { createUser, createGroupWithMember, createPost, createComment } from './helpers.js'

const sql = fs.readFileSync(
  new URL('../prisma/migrations/20261224120000_flatten_comment_replies/migration.sql', import.meta.url),
  'utf8'
)

describe('flatten_comment_replies migration', () => {
  it('moves deep replies onto the top-level comment and leaves everything else alone', async () => {
    const author = await createUser()
    const group = await createGroupWithMember(author)
    const post = await createPost({ groupId: group.id, authorId: author.id })
    const comment = (parentId?: string) => createComment({ postId: post.id, authorId: author.id, parentId })

    const root = await comment()
    const reply = await comment(root.id)
    const nested = await comment(reply.id)
    const deeper = await comment(nested.id)
    const otherRoot = await comment()
    const otherReply = await comment(otherRoot.id)
    // A cycle can't be created through the API; the migration must still end.
    const loopA = await comment()
    const loopB = await comment(loopA.id)
    await prisma.comment.update({ where: { id: loopA.id }, data: { parentId: loopB.id } })

    const rows = () => prisma.comment.findMany({ orderBy: { id: 'asc' } })
    const before = await rows()

    expect(await prisma.$executeRawUnsafe(sql)).toBe(2)

    const expected = before.map((c) => (c.id === nested.id || c.id === deeper.id ? { ...c, parentId: root.id } : c))
    expect(await rows()).toEqual(expected)
    expect(expected.find((c) => c.id === reply.id)!.parentId).toBe(root.id)
    expect(expected.find((c) => c.id === otherReply.id)!.parentId).toBe(otherRoot.id)

    // Nothing left to do on a second run.
    expect(await prisma.$executeRawUnsafe(sql)).toBe(0)
  })
})
