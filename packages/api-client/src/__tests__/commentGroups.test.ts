import { describe, it, expect } from 'vitest'

import { commentAttachments, flattenReplies, groupCommentAttachments } from '../commentGroups'
import type { Comment } from '../types'

const BASE_TIME = Date.parse('2026-07-25T10:00:00.000Z')

function makeComment(overrides: Partial<Comment> & { id: string }): Comment {
  return {
    postId: 'post-1',
    authorId: 'user-1',
    author: { id: 'user-1', name: 'Tim', avatarUrl: null },
    content: '',
    createdAt: new Date(BASE_TIME).toISOString(),
    parentId: null,
    assetUrl: null,
    attachmentUrl: null,
    attachmentUrls: [],
    metadata: null,
    likeCount: 0,
    likedByMe: false,
    myReaction: null,
    reactions: {},
    ...overrides,
  }
}

/** A photo-only comment `minutesAfter` minutes into the thread. */
function photoComment(id: string, minutesAfter: number, overrides: Partial<Comment> = {}): Comment {
  return makeComment({
    id,
    attachmentUrls: [`/uploads/${id}.jpg`],
    attachmentUrl: `/uploads/${id}.jpg`,
    createdAt: new Date(BASE_TIME + minutesAfter * 60_000).toISOString(),
    ...overrides,
  })
}

describe('commentAttachments', () => {
  it('reads attachmentUrls when present', () => {
    const comment = makeComment({ id: 'c1', attachmentUrls: ['/uploads/a.jpg', '/uploads/b.jpg'] })
    expect(commentAttachments(comment)).toEqual(['/uploads/a.jpg', '/uploads/b.jpg'])
  })

  it('falls back to the legacy attachmentUrl (older server, no attachmentUrls)', () => {
    const comment = makeComment({ id: 'c1', attachmentUrl: '/uploads/a.jpg', attachmentUrls: undefined })
    expect(commentAttachments(comment)).toEqual(['/uploads/a.jpg'])
  })

  it('is empty for a text-only comment', () => {
    expect(commentAttachments(makeComment({ id: 'c1', content: 'hi' }))).toEqual([])
  })
})

describe('groupCommentAttachments', () => {
  it('bundles adjacent photo-only comments from the same author', () => {
    const groups = groupCommentAttachments([photoComment('c1', 0), photoComment('c2', 1), photoComment('c3', 2)])

    expect(groups).toHaveLength(1)
    expect(groups[0].isBundle).toBe(true)
    expect(groups[0].lead.id).toBe('c1')
    expect(groups[0].attachments.map((a) => a.url)).toEqual(['/uploads/c1.jpg', '/uploads/c2.jpg', '/uploads/c3.jpg'])
    expect(groups[0].latestCreatedAt).toBe(photoComment('c3', 2).createdAt)
  })

  it('flattens a multi-photo comment into the same bundle', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0, { attachmentUrls: ['/uploads/a.jpg', '/uploads/b.jpg'] }),
      photoComment('c2', 1),
    ])

    expect(groups[0].attachments.map((a) => a.url)).toEqual(['/uploads/a.jpg', '/uploads/b.jpg', '/uploads/c2.jpg'])
    expect(groups[0].attachments[1].commentId).toBe('c1')
  })

  it('keeps a single multi-photo comment as a non-bundle group', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0, { attachmentUrls: ['/uploads/a.jpg', '/uploads/b.jpg'] }),
    ])

    expect(groups).toHaveLength(1)
    expect(groups[0].isBundle).toBe(false)
    expect(groups[0].attachments).toHaveLength(2)
  })

  it('never merges a comment that has text', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0),
      photoComment('c2', 1, { content: 'look at this' }),
      photoComment('c3', 2),
    ])

    expect(groups.map((g) => g.comments.map((c) => c.id))).toEqual([['c1'], ['c2'], ['c3']])
  })

  it('never merges a handler-authored comment (trip check-in / album photo)', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0),
      photoComment('c2', 1, {
        metadata: { kind: 'trip_checkin', checkinId: 'x', place: 'Rome', photoUrls: [] },
      }),
      photoComment('c3', 2),
    ])

    expect(groups.map((g) => g.comments.map((c) => c.id))).toEqual([['c1'], ['c2'], ['c3']])
  })

  it('splits on a different author, a different thread level, and a different pinned asset', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0),
      photoComment('c2', 1, { authorId: 'user-2' }),
      photoComment('c3', 2, { parentId: 'c1' }),
      photoComment('c4', 3, { assetUrl: '/uploads/post-photo.jpg' }),
    ])

    expect(groups.map((g) => g.comments.map((c) => c.id))).toEqual([['c1'], ['c2'], ['c3'], ['c4']])
  })

  it('splits when the gap exceeds the bundling window', () => {
    const groups = groupCommentAttachments([photoComment('c1', 0), photoComment('c2', 30)])
    expect(groups.map((g) => g.comments.map((c) => c.id))).toEqual([['c1'], ['c2']])
  })

  // Deliberately not the sum: one person reacting to three photos of the same
  // burst would read as three reactions, and there are no reactor ids in the
  // response to deduplicate by. The count describes the comment the button
  // acts on, so number and button always agree.
  it('reports the reactions of the comment the user already reacted to, not the sum', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0, { likeCount: 2 }),
      photoComment('c2', 1, { likeCount: 1, likedByMe: true, myReaction: 'LOVE' }),
      photoComment('c3', 2, { likeCount: 3, likedByMe: true, myReaction: 'LIKE' }),
    ])

    expect(groups[0].likeCount).toBe(1)
    expect(groups[0].myReaction).toBe('LOVE')
    expect(groups[0].reactionTargetId).toBe('c2')
  })

  it('targets the lead comment when the user has not reacted', () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0, { likeCount: 4 }),
      photoComment('c2', 1, { likeCount: 2 }),
    ])
    expect(groups[0].myReaction).toBeNull()
    expect(groups[0].reactionTargetId).toBe('c1')
    expect(groups[0].likeCount).toBe(4)
  })

  it('leaves ordinary text comments as groups of one, in order', () => {
    const groups = groupCommentAttachments([
      makeComment({ id: 'c1', content: 'hello' }),
      makeComment({ id: 'c2', content: 'hi there', authorId: 'user-2' }),
    ])

    expect(groups.map((g) => g.key)).toEqual(['c1', 'c2'])
    expect(groups.every((g) => !g.isBundle)).toBe(true)
  })
})

describe('flattenReplies', () => {
  const reply = (id: string, parentId: string | null) => makeComment({ id, parentId })
  const parents = (comments: Comment[]) => comments.map((c) => [c.id, c.parentId])

  it('returns the same list when the thread is already one level deep', () => {
    const comments = [reply('a', null), reply('b', 'a')]
    expect(flattenReplies(comments)).toBe(comments)
  })

  it('files a reply to a reply under the top-level comment', () => {
    const comments = [reply('a', null), reply('b', 'a'), reply('c', 'b')]
    const result = flattenReplies(comments)

    expect(parents(result)).toEqual([
      ['a', null],
      ['b', 'a'],
      ['c', 'a'],
    ])
    expect(result[0]).toBe(comments[0])
    expect(result[1]).toBe(comments[1])
    expect(comments[2].parentId).toBe('b')
  })

  it('flattens any depth and keeps the order, even with children listed first', () => {
    const result = flattenReplies([
      reply('d', 'c'),
      reply('x', null),
      reply('c', 'b'),
      reply('b', 'a'),
      reply('a', null),
    ])

    expect(parents(result)).toEqual([
      ['d', 'a'],
      ['x', null],
      ['c', 'a'],
      ['b', 'a'],
      ['a', null],
    ])
  })

  it('keeps a chain with a missing ancestor together under the missing id', () => {
    const comments = [reply('b', 'gone'), reply('c', 'b'), reply('d', 'c')]
    const result = flattenReplies(comments)

    expect(parents(result)).toEqual([
      ['b', 'gone'],
      ['c', 'gone'],
      ['d', 'gone'],
    ])
    expect(result[0]).toBe(comments[0])
  })

  it('terminates on a cycle and leaves it untouched', () => {
    const comments = [reply('a', 'b'), reply('b', 'a'), reply('c', 'a'), reply('self', 'self')]
    expect(flattenReplies(comments)).toBe(comments)
  })
})

describe('groupCommentAttachments and API token labels', () => {
  it("keeps an integration's photos apart from the member's own", () => {
    const groups = groupCommentAttachments([
      photoComment('c1', 0),
      photoComment('c2', 1, { via: { name: null } }),
      photoComment('c3', 2, { via: { name: null } }),
      photoComment('c4', 3, { via: { name: 'Bot' } }),
    ])
    expect(groups.map((g) => g.comments.map((c) => c.id))).toEqual([['c1'], ['c2', 'c3'], ['c4']])
  })
})
