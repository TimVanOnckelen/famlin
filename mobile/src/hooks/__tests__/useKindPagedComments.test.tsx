import React from 'react'
import { renderHook, waitFor, act } from '@testing-library/react-native'
import { QueryClient, QueryClientProvider, notifyManager } from '@tanstack/react-query'
import { fetchComments, fetchCommentsPage } from '@famlin/api-client'
import { Comment } from '@/types'
import { useKindPagedComments } from '../useKindPagedComments'

// See usePostMutations.test.tsx: notify synchronously so cache updates land
// inside the act() that caused them.
notifyManager.setScheduler((callback) => callback())

jest.mock('@famlin/api-client', () => ({
  ...jest.requireActual('@famlin/api-client'),
  fetchComments: jest.fn(),
  fetchCommentsPage: jest.fn(),
}))

let mockSupport = 'supported'
let mockServerInfoPending = false
jest.mock('@/hooks/useServerInfo', () => ({
  useServerInfo: () => ({ isPending: mockServerInfoPending }),
  useServerFeatureSupport: () => mockSupport,
}))

function comment(id: string, createdAt: string, extra: Partial<Comment> = {}): Comment {
  return {
    id,
    postId: 'p1',
    authorId: 'u1',
    author: { id: 'u1', name: 'Alice', avatarUrl: null },
    content: id,
    parentId: null,
    likeCount: 0,
    likedByMe: false,
    createdAt,
    metadata: null,
    ...extra,
  } as unknown as Comment
}

const checkin = (id: string, createdAt: string) =>
  comment(id, createdAt, {
    metadata: { kind: 'trip_checkin', checkinId: id, place: 'Rome', photoUrls: [] },
  } as unknown as Partial<Comment>)

let client: QueryClient

function wrapper({ children }: { children: React.ReactNode }) {
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>
}

beforeEach(() => {
  jest.clearAllMocks()
  mockSupport = 'supported'
  mockServerInfoPending = false
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity } } })
})

afterEach(() => client.clear())

describe('useKindPagedComments', () => {
  it('pages each kind separately on a server with commentKindFilter', async () => {
    jest.mocked(fetchCommentsPage).mockImplementation(async (_postId, options = {}) => {
      if (options.kind === 'plain') {
        return { items: [comment('p1', '2026-01-05T00:00:00.000Z')], nextCursor: null, totalCount: 7 }
      }
      return options.cursor
        ? { items: [checkin('k1', '2026-01-01T00:00:00.000Z')], nextCursor: null, totalCount: 2 }
        : { items: [checkin('k2', '2026-01-02T00:00:00.000Z')], nextCursor: 'k2', totalCount: 2 }
    })

    const { result } = await renderHook(() => useKindPagedComments('p1', 'trip_checkin'), { wrapper })
    await waitFor(() => expect(result.current.comments).toHaveLength(2))

    expect(fetchComments).not.toHaveBeenCalled()
    expect(fetchCommentsPage).toHaveBeenCalledWith('p1', { cursor: null, kind: 'trip_checkin' })
    expect(fetchCommentsPage).toHaveBeenCalledWith('p1', { cursor: null, kind: 'plain' })
    expect(result.current.plainCount).toBe(7)
    expect(result.current.plain.hasMore).toBe(false)
    expect(result.current.primary.hasMore).toBe(true)

    await act(async () => {
      result.current.primary.loadMore()
    })
    await waitFor(() => expect(result.current.primary.hasMore).toBe(false))

    expect(fetchCommentsPage).toHaveBeenCalledWith('p1', { cursor: 'k2', kind: 'trip_checkin' })
    // Oldest first across the loaded pages, then the plain threads.
    expect(result.current.comments!.map((c) => c.id)).toEqual(['k1', 'k2', 'p1'])
  })

  it.each(['unsupported', 'unknown'])('loads the whole flat thread when support is %s', async (support) => {
    mockSupport = support
    jest
      .mocked(fetchComments)
      .mockResolvedValue([checkin('k1', '2026-01-01T00:00:00.000Z'), comment('p1', '2026-01-02T00:00:00.000Z')])

    const { result } = await renderHook(() => useKindPagedComments('p1', 'trip_checkin'), { wrapper })
    await waitFor(() => expect(result.current.comments).toHaveLength(2))

    expect(fetchComments).toHaveBeenCalledWith('p1')
    expect(fetchCommentsPage).not.toHaveBeenCalled()
    expect(result.current.plainCount).toBeUndefined()
    expect(result.current.primary.hasMore).toBe(false)
    expect(result.current.plain.hasMore).toBe(false)
    expect(client.getQueryData(['comments', 'p1'])).toHaveLength(2)
  })

  it('fetches nothing while server-info is still loading', async () => {
    mockSupport = 'unknown'
    mockServerInfoPending = true

    const { result } = await renderHook(() => useKindPagedComments('p1', 'album_photo'), { wrapper })

    expect(result.current.comments).toBeUndefined()
    expect(fetchComments).not.toHaveBeenCalled()
    expect(fetchCommentsPage).not.toHaveBeenCalled()
  })

  it('refetch refreshes the paged threads', async () => {
    jest.mocked(fetchCommentsPage).mockResolvedValue({ items: [], nextCursor: null, totalCount: 0 })

    const { result } = await renderHook(() => useKindPagedComments('p1', 'album_photo'), { wrapper })
    await waitFor(() => expect(result.current.comments).toEqual([]))
    expect(fetchCommentsPage).toHaveBeenCalledTimes(2)

    await act(async () => {
      await result.current.refetch()
    })

    expect(fetchCommentsPage).toHaveBeenCalledTimes(4)
    expect(fetchCommentsPage).toHaveBeenCalledWith('p1', { cursor: null, kind: 'album_photo' })
  })
})
