import { describe, it, expect, beforeEach, vi } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import type { Comment } from '../types'

vi.mock('../client', () => ({
  api: { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() },
}))

const comment = (id: string, createdAt: string): Comment =>
  ({ id, postId: 'post-1', createdAt, content: id, likeCount: 0 }) as unknown as Comment

describe('comments paging (issue #130)', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('requests a page and passes the paged response through', async () => {
    const client = await import('../client.js')
    const page = { items: [comment('c1', '2026-01-01T00:00:00.000Z')], nextCursor: 'next' }
    ;(client.api.get as any).mockResolvedValue({ data: page })

    const { fetchCommentsPage } = await import('../comments.js')
    expect(await fetchCommentsPage('post-1', { cursor: 'abc' })).toEqual(page)
    expect(client.api.get).toHaveBeenCalledWith('/posts/post-1/comments', { params: { take: 30, cursor: 'abc' } })
  })

  it('treats an older server’s bare array as one final page', async () => {
    const client = await import('../client.js')
    const all = [comment('c1', '2026-01-01T00:00:00.000Z')]
    ;(client.api.get as any).mockResolvedValue({ data: all })

    const { fetchCommentsPage } = await import('../comments.js')
    expect(await fetchCommentsPage('post-1')).toEqual({ items: all, nextCursor: null })
  })

  it('flattens pages oldest-first without duplicates', async () => {
    const { flattenCommentPages } = await import('../comments.js')
    const newer = comment('c2', '2026-01-02T00:00:00.000Z')
    const older = comment('c1', '2026-01-01T00:00:00.000Z')
    const flat = flattenCommentPages([
      { items: [newer], nextCursor: 'x' },
      { items: [older, newer], nextCursor: null },
    ])
    expect(flat.map((c) => c.id)).toEqual(['c1', 'c2'])
  })

  it('patches and adds comments in both the flat and the paged cache', async () => {
    const { addCommentToCaches, patchCommentInCaches, pagedCommentsQueryKey } = await import('../comments.js')
    const qc = new QueryClient()
    const c1 = comment('c1', '2026-01-01T00:00:00.000Z')
    qc.setQueryData(['comments', 'post-1'], [c1])
    qc.setQueryData(pagedCommentsQueryKey('post-1'), {
      pages: [{ items: [c1], nextCursor: null }],
      pageParams: [null],
    })

    patchCommentInCaches(qc, 'post-1', 'c1', (c) => ({ ...c, likeCount: 1 }))
    addCommentToCaches(qc, 'post-1', comment('c2', '2026-01-02T00:00:00.000Z'))

    expect(qc.getQueryData<Comment[]>(['comments', 'post-1'])!.map((c) => [c.id, c.likeCount])).toEqual([
      ['c1', 1],
      ['c2', 0],
    ])
    const paged = qc.getQueryData<{ pages: { items: Comment[] }[] }>(pagedCommentsQueryKey('post-1'))!
    expect(paged.pages[0].items.map((c) => [c.id, c.likeCount])).toEqual([
      ['c2', 0],
      ['c1', 1],
    ])
  })

  it('sends the kind filter (issue #494)', async () => {
    const client = await import('../client.js')
    ;(client.api.get as any).mockResolvedValue({ data: { items: [], nextCursor: null, totalCount: 0 } })

    const { fetchCommentsPage } = await import('../comments.js')
    await fetchCommentsPage('post-1', { kind: 'plain' })
    expect(client.api.get).toHaveBeenCalledWith('/posts/post-1/comments', { params: { take: 30, kind: 'plain' } })
  })

  it('adds a new comment only to the paged threads it belongs in', async () => {
    const { addCommentToCaches, patchCommentInCaches, pagedCommentsQueryKey } = await import('../comments.js')
    const qc = new QueryClient()
    const checkin = {
      ...comment('k1', '2026-01-01T00:00:00.000Z'),
      metadata: { kind: 'trip_checkin', checkinId: 'x', place: 'Rome', photoUrls: [] },
    } as unknown as Comment
    const empty = { pages: [{ items: [], nextCursor: null, totalCount: 0 }], pageParams: [null] }
    qc.setQueryData(pagedCommentsQueryKey('post-1', 'plain'), empty)
    qc.setQueryData(pagedCommentsQueryKey('post-1', 'trip_checkin'), {
      pages: [{ items: [checkin], nextCursor: null, totalCount: 1 }],
      pageParams: [null],
    })

    // A plain top-level comment joins the 'plain' thread only, and bumps its count.
    addCommentToCaches(qc, 'post-1', comment('p1', '2026-01-02T00:00:00.000Z'))
    // A reply joins the thread holding its parent, without counting as a thread.
    addCommentToCaches(qc, 'post-1', { ...comment('r1', '2026-01-03T00:00:00.000Z'), parentId: 'k1' })
    patchCommentInCaches(qc, 'post-1', 'k1', (c) => ({ ...c, likeCount: 3 }))

    type Paged = { pages: { items: Comment[]; totalCount?: number }[] }
    const plain = qc.getQueryData<Paged>(pagedCommentsQueryKey('post-1', 'plain'))!
    const checkins = qc.getQueryData<Paged>(pagedCommentsQueryKey('post-1', 'trip_checkin'))!
    expect(plain.pages[0].items.map((c) => c.id)).toEqual(['p1'])
    expect(plain.pages[0].totalCount).toBe(1)
    expect(checkins.pages[0].items.map((c) => [c.id, c.likeCount])).toEqual([
      ['r1', 0],
      ['k1', 3],
    ])
    expect(checkins.pages[0].totalCount).toBe(1)
  })

  it('matches comment kinds the way the server filters them', async () => {
    const { commentMatchesKind } = await import('../comments.js')
    const plain = comment('p', '2026-01-01T00:00:00.000Z')
    const photo = { ...plain, metadata: { kind: 'album_photo' } } as unknown as Comment
    expect(commentMatchesKind(plain, 'plain')).toBe(true)
    expect(commentMatchesKind(photo, 'plain')).toBe(false)
    expect(commentMatchesKind(photo, 'album_photo')).toBe(true)
    expect(commentMatchesKind(photo, undefined)).toBe(true)
  })
})
