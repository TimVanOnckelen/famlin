import { useMemo } from 'react'
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  fetchComments,
  fetchCommentsPage,
  flattenCommentPages,
  pagedCommentsQueryKey,
  type CommentKind,
} from '@famlin/api-client'
import { Comment } from '@/types'
import { useServerFeatureSupport, useServerInfo } from '@/hooks/useServerInfo'

export interface PagedSection {
  // Whether the server holds older threads of this kind than the ones loaded.
  hasMore: boolean
  loadMore: () => void
  isLoadingMore: boolean
}

const NO_MORE: PagedSection = { hasMore: false, loadMore: () => {}, isLoadingMore: false }

export interface KindPagedComments {
  // Every loaded comment of the post — the `primaryKind` threads plus the
  // plain-comment threads, replies included — as one flat oldest-first list,
  // the shape fetchComments returns, so the screens' existing splitters
  // (splitTripComments, collectAlbumPhotos) work unchanged in both modes.
  comments: Comment[] | undefined
  // The `primaryKind` threads (trip check-ins, album photo contributions).
  primary: PagedSection
  // The plain-comment threads ("comments on the trip/album").
  plain: PagedSection
  // How many plain top-level comments the post has in total, from the paged
  // response; `undefined` on an older server, where the whole thread is
  // loaded and the caller counts it itself.
  plainCount: number | undefined
  // Refreshes whichever source is in use (after a check-in, a new comment…).
  refetch: () => Promise<void>
}

// A trip's or album's comment thread (issue #494). On a server with
// `commentKindFilter` it loads the `primaryKind` threads and the plain
// comments as two separate newest-first paged queries (children of
// ['comments', postId]), each with its own "load more". Any other server
// would ignore `kind` and return unfiltered pages, so there it keeps the
// original behaviour: the whole flat thread under ['comments', postId], with
// nothing more to load. Nothing is fetched while server-info is still
// loading, so a supporting server never pays for the whole thread first.
export function useKindPagedComments(postId: string, primaryKind: CommentKind): KindPagedComments {
  const queryClient = useQueryClient()
  const support = useServerFeatureSupport('commentKindFilter')
  const { isPending: serverInfoPending } = useServerInfo()
  const paged = support === 'supported'
  const legacy = !paged && !serverInfoPending

  const legacyQuery = useQuery({
    queryKey: ['comments', postId],
    queryFn: () => fetchComments(postId),
    enabled: legacy,
  })

  const primaryQuery = useInfiniteQuery({
    queryKey: pagedCommentsQueryKey(postId, primaryKind),
    queryFn: ({ pageParam }) => fetchCommentsPage(postId, { cursor: pageParam, kind: primaryKind }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: paged,
  })

  const plainQuery = useInfiniteQuery({
    queryKey: pagedCommentsQueryKey(postId, 'plain'),
    queryFn: ({ pageParam }) => fetchCommentsPage(postId, { cursor: pageParam, kind: 'plain' }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: paged,
  })

  const comments = useMemo(() => {
    if (!paged) return legacyQuery.data
    if (!primaryQuery.data && !plainQuery.data) return undefined
    // The two kinds partition the post's top-level threads, so their pages
    // never share a comment; each list is already oldest-first and deduped.
    return [
      ...flattenCommentPages(primaryQuery.data?.pages ?? []),
      ...flattenCommentPages(plainQuery.data?.pages ?? []),
    ]
  }, [paged, legacyQuery.data, primaryQuery.data, plainQuery.data])

  function section(query: typeof primaryQuery): PagedSection {
    if (!paged) return NO_MORE
    return {
      hasMore: query.hasNextPage,
      isLoadingMore: query.isFetchingNextPage,
      loadMore: () => {
        if (query.hasNextPage && !query.isFetchingNextPage) query.fetchNextPage()
      },
    }
  }

  const firstPlainPage = plainQuery.data?.pages[0]
  const plainCount = !paged
    ? undefined
    : (firstPlainPage?.totalCount ??
      (plainQuery.data ? flattenCommentPages(plainQuery.data.pages).filter((c) => !c.parentId).length : undefined))

  return {
    comments,
    primary: section(primaryQuery),
    plain: section(plainQuery),
    plainCount,
    // Paged keys are children of ['comments', postId], so this covers both
    // modes (and only refetches queries that are actually in use).
    refetch: () => queryClient.invalidateQueries({ queryKey: ['comments', postId] }),
  }
}
