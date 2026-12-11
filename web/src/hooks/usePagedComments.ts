import { useInfiniteQuery } from '@tanstack/react-query'
import { CommentKind, fetchCommentsPage, pagedCommentsQueryKey } from '@famlin/api-client'

// A post's comment thread paged newest-first (issues #130/#494), optionally
// narrowed to one kind of top-level comment. CommentsSection, the trip
// timeline and the album grid all read through this one definition, so two
// readers of the same post + kind (e.g. TripDetailPage's section count and
// its CommentsSection) share one cache entry and one request. `readOnly`
// observes that entry without fetching it — for a reader mounted next to the
// component that owns the fetch, since a second mounting observer would
// refetch the (immediately stale) thread.
export function usePagedComments(postId: string, kind?: CommentKind, { readOnly = false } = {}) {
  return useInfiniteQuery({
    queryKey: pagedCommentsQueryKey(postId, kind),
    queryFn: ({ pageParam }) => fetchCommentsPage(postId, { cursor: pageParam, kind }),
    initialPageParam: null as string | null,
    getNextPageParam: (lastPage) => lastPage.nextCursor,
    enabled: !readOnly,
  })
}
