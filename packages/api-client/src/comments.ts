import { QueryClient } from '@tanstack/react-query'
import { api } from './client'
import { Comment, ReactionType } from './types'
import { ReactionResult } from './posts'

export async function fetchComments(postId: string, assetUrl?: string): Promise<Comment[]> {
  const response = await api.get<Comment[]>(`/posts/${postId}/comments`, {
    params: assetUrl ? { assetUrl } : undefined,
  })
  return response.data
}

// --- Paginated thread (issue #130, server feature `paginatedComments`) ------
// `GET /posts/:postId/comments?take=&cursor=` pages a thread newest-first by
// top-level comment: each page holds the `take` newest top-level comments
// older than the cursor plus every reply under them, so a thread never splits
// across pages. Servers without the feature ignore the params and return the
// whole thread as a bare array — fetchCommentsPage turns that into a single,
// final page, so callers need no fallback of their own.

export interface CommentsPage {
  items: Comment[]
  nextCursor: string | null
  // How many top-level threads match the request (its `kind` filter, if
  // any) across every page — present on paged responses from servers with
  // `commentKindFilter`, absent from older ones and the legacy bare array.
  totalCount?: number
}

export const COMMENTS_PAGE_SIZE = 30

// Narrows a paged thread to one kind of top-level comment (issue #494,
// server feature `commentKindFilter`): `trip_checkin` (a trip's check-ins),
// `album_photo` (an album's photo contributions) or `plain` (ordinary
// comments — no handler metadata). The filter applies to a thread's
// top-level comment; its replies always come with it. Without the feature a
// server ignores `kind` and returns every thread, so callers must check
// serverFeatureSupport('commentKindFilter') before relying on it.
export type CommentKind = 'trip_checkin' | 'album_photo' | 'plain'

// Whether a top-level comment belongs to `kind`'s threads (the server's
// rule, mirrored for the cache helpers below).
export function commentMatchesKind(comment: Comment, kind: CommentKind | undefined): boolean {
  if (!kind) return true
  const raw: unknown = comment.metadata?.kind
  const metadataKind = typeof raw === 'string' ? raw : null
  return kind === 'plain' ? metadataKind === null : metadataKind === kind
}

// The useInfiniteQuery key for a post's paged thread. Deliberately a child of
// ['comments', postId], so every existing invalidation of that prefix (after
// a check-in, an album upload, a delete) refetches the paged thread too. A
// kind-filtered thread gets its own key under the same ['comments', postId,
// 'paged'] prefix, which the cache helpers below walk.
export const pagedCommentsQueryKey = (postId: string, kind?: CommentKind) =>
  kind ? (['comments', postId, 'paged', kind] as const) : (['comments', postId, 'paged'] as const)

export async function fetchCommentsPage(
  postId: string,
  options: { cursor?: string | null; take?: number; assetUrl?: string; kind?: CommentKind } = {}
): Promise<CommentsPage> {
  const response = await api.get<CommentsPage | Comment[]>(`/posts/${postId}/comments`, {
    params: {
      take: options.take ?? COMMENTS_PAGE_SIZE,
      ...(options.cursor ? { cursor: options.cursor } : {}),
      ...(options.assetUrl ? { assetUrl: options.assetUrl } : {}),
      // Only honoured by servers listing `commentKindFilter` — see CommentKind.
      ...(options.kind ? { kind: options.kind } : {}),
    },
  })
  const data = response.data
  return Array.isArray(data) ? { items: data, nextCursor: null } : data
}

// A paged thread in display order: oldest first, each comment once (a page
// refetched after new comments arrived can overlap the one before it).
export function flattenCommentPages(pages: readonly CommentsPage[]): Comment[] {
  const byId = new Map<string, Comment>()
  for (const page of pages) for (const comment of page.items) byId.set(comment.id, comment)
  return [...byId.values()].sort((a, b) =>
    a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1
  )
}

type InfiniteComments = { pages: CommentsPage[]; pageParams: unknown[] }

// Every paged thread cached for a post — the unfiltered one and each
// kind-filtered one — with the kind its key carries.
function pagedThreads(queryClient: QueryClient, postId: string) {
  return queryClient
    .getQueriesData<InfiniteComments>({ queryKey: ['comments', postId, 'paged'] })
    .map(([queryKey, data]) => ({ queryKey, data, kind: queryKey[3] as CommentKind | undefined }))
}

// Applies `patch` to one comment in every cache a post's thread can live in:
// the flat ['comments', postId] list (fetchComments — older servers' trip and
// album screens) and each paged thread (pagedCommentsQueryKey).
export function patchCommentInCaches(
  queryClient: QueryClient,
  postId: string,
  commentId: string,
  patch: (comment: Comment) => Comment
) {
  const apply = (comment: Comment) => (comment.id === commentId ? patch(comment) : comment)
  queryClient.setQueryData<Comment[]>(['comments', postId], (old) => old?.map(apply))
  for (const { queryKey, data } of pagedThreads(queryClient, postId)) {
    if (!data) continue
    queryClient.setQueryData<InfiniteComments>(queryKey, {
      ...data,
      pages: data.pages.map((page) => ({ ...page, items: page.items.map(apply) })),
    })
  }
}

// Adds a just-created comment to every cache it belongs in — on a paged
// thread, to the newest page, which is where the server would put it on a
// refetch. A top-level comment joins the unfiltered thread and the threads
// whose kind it matches; a reply joins every thread holding its parent.
export function addCommentToCaches(queryClient: QueryClient, postId: string, comment: Comment) {
  queryClient.setQueryData<Comment[]>(['comments', postId], (old) => (old ? [...old, comment] : old))
  for (const { queryKey, data, kind } of pagedThreads(queryClient, postId)) {
    if (!data || data.pages.length === 0) continue
    const belongs = comment.parentId
      ? data.pages.some((page) => page.items.some((c) => c.id === comment.parentId))
      : commentMatchesKind(comment, kind)
    if (!belongs) continue
    const [first, ...rest] = data.pages
    const counted = !comment.parentId && first.totalCount !== undefined
    queryClient.setQueryData<InfiniteComments>(queryKey, {
      ...data,
      pages: [
        {
          ...first,
          items: [comment, ...first.items],
          ...(counted ? { totalCount: first.totalCount! + 1 } : {}),
        },
        ...rest,
      ],
    })
  }
}

export interface CreateCommentBody {
  // Optional so a comment can be photo/video-only — the server rejects a
  // request with neither content nor attachments.
  content?: string
  parentId?: string
  mentionedUserIds?: string[]
  assetUrl?: string
  // Photos/videos the commenter uploaded as part of this comment itself
  // (from POST /api/uploads) — distinct from assetUrl above. attachmentUrl is
  // the legacy single-attachment field; send attachmentUrls (max
  // resolveServerLimits().maxAttachments), which wins when the server understands it.
  attachmentUrl?: string
  attachmentUrls?: string[]
}

export async function createComment(postId: string, data: CreateCommentBody): Promise<Comment> {
  const response = await api.post<Comment>(`/posts/${postId}/comments`, data)
  return response.data
}

export interface UpdateCommentBody {
  content?: string
  // The comment's complete attachment list after the edit — send it to add or
  // remove photos (it replaces the stored list wholesale), omit it to leave
  // them untouched. The two fields are independent, but the server rejects an
  // edit that would leave the comment with neither text nor photos.
  // A handler-authored comment (a TRIP check-in, an ALBUM contribution) keeps
  // its photos elsewhere and rejects attachment edits — text only there.
  attachmentUrl?: string
  attachmentUrls?: string[]
}

export async function updateComment(commentId: string, data: UpdateCommentBody): Promise<Comment> {
  const response = await api.patch<Comment>(`/comments/${commentId}`, data)
  return response.data
}

export async function deleteComment(commentId: string): Promise<void> {
  await api.delete(`/comments/${commentId}`)
}

export async function reactToComment(commentId: string, type: ReactionType): Promise<ReactionResult> {
  const response = await api.post<ReactionResult>(`/comments/${commentId}/like`, { type })
  return response.data
}
