"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.pagedCommentsQueryKey = exports.COMMENTS_PAGE_SIZE = void 0;
exports.fetchComments = fetchComments;
exports.commentMatchesKind = commentMatchesKind;
exports.fetchCommentsPage = fetchCommentsPage;
exports.flattenCommentPages = flattenCommentPages;
exports.patchCommentInCaches = patchCommentInCaches;
exports.addCommentToCaches = addCommentToCaches;
exports.createComment = createComment;
exports.updateComment = updateComment;
exports.deleteComment = deleteComment;
exports.reactToComment = reactToComment;
const client_1 = require("./client");
async function fetchComments(postId, assetUrl) {
    const response = await client_1.api.get(`/posts/${postId}/comments`, {
        params: assetUrl ? { assetUrl } : undefined,
    });
    return response.data;
}
exports.COMMENTS_PAGE_SIZE = 30;
// Whether a top-level comment belongs to `kind`'s threads (the server's
// rule, mirrored for the cache helpers below).
function commentMatchesKind(comment, kind) {
    if (!kind)
        return true;
    const raw = comment.metadata?.kind;
    const metadataKind = typeof raw === 'string' ? raw : null;
    return kind === 'plain' ? metadataKind === null : metadataKind === kind;
}
// The useInfiniteQuery key for a post's paged thread. Deliberately a child of
// ['comments', postId], so every existing invalidation of that prefix (after
// a check-in, an album upload, a delete) refetches the paged thread too. A
// kind-filtered thread gets its own key under the same ['comments', postId,
// 'paged'] prefix, which the cache helpers below walk.
const pagedCommentsQueryKey = (postId, kind) => kind ? ['comments', postId, 'paged', kind] : ['comments', postId, 'paged'];
exports.pagedCommentsQueryKey = pagedCommentsQueryKey;
async function fetchCommentsPage(postId, options = {}) {
    const response = await client_1.api.get(`/posts/${postId}/comments`, {
        params: {
            take: options.take ?? exports.COMMENTS_PAGE_SIZE,
            ...(options.cursor ? { cursor: options.cursor } : {}),
            ...(options.assetUrl ? { assetUrl: options.assetUrl } : {}),
            // Only honoured by servers listing `commentKindFilter` — see CommentKind.
            ...(options.kind ? { kind: options.kind } : {}),
        },
    });
    const data = response.data;
    return Array.isArray(data) ? { items: data, nextCursor: null } : data;
}
// A paged thread in display order: oldest first, each comment once (a page
// refetched after new comments arrived can overlap the one before it).
function flattenCommentPages(pages) {
    const byId = new Map();
    for (const page of pages)
        for (const comment of page.items)
            byId.set(comment.id, comment);
    return [...byId.values()].sort((a, b) => a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1);
}
// Every paged thread cached for a post — the unfiltered one and each
// kind-filtered one — with the kind its key carries.
function pagedThreads(queryClient, postId) {
    return queryClient
        .getQueriesData({ queryKey: ['comments', postId, 'paged'] })
        .map(([queryKey, data]) => ({ queryKey, data, kind: queryKey[3] }));
}
// Applies `patch` to one comment in every cache a post's thread can live in:
// the flat ['comments', postId] list (fetchComments — older servers' trip and
// album screens) and each paged thread (pagedCommentsQueryKey).
function patchCommentInCaches(queryClient, postId, commentId, patch) {
    const apply = (comment) => (comment.id === commentId ? patch(comment) : comment);
    queryClient.setQueryData(['comments', postId], (old) => old?.map(apply));
    for (const { queryKey, data } of pagedThreads(queryClient, postId)) {
        if (!data)
            continue;
        queryClient.setQueryData(queryKey, {
            ...data,
            pages: data.pages.map((page) => ({ ...page, items: page.items.map(apply) })),
        });
    }
}
// Adds a just-created comment to every cache it belongs in — on a paged
// thread, to the newest page, which is where the server would put it on a
// refetch. A top-level comment joins the unfiltered thread and the threads
// whose kind it matches; a reply joins every thread holding its parent.
function addCommentToCaches(queryClient, postId, comment) {
    queryClient.setQueryData(['comments', postId], (old) => (old ? [...old, comment] : old));
    for (const { queryKey, data, kind } of pagedThreads(queryClient, postId)) {
        if (!data || data.pages.length === 0)
            continue;
        const belongs = comment.parentId
            ? data.pages.some((page) => page.items.some((c) => c.id === comment.parentId))
            : commentMatchesKind(comment, kind);
        if (!belongs)
            continue;
        const [first, ...rest] = data.pages;
        const counted = !comment.parentId && first.totalCount !== undefined;
        queryClient.setQueryData(queryKey, {
            ...data,
            pages: [
                {
                    ...first,
                    items: [comment, ...first.items],
                    ...(counted ? { totalCount: first.totalCount + 1 } : {}),
                },
                ...rest,
            ],
        });
    }
}
async function createComment(postId, data) {
    const response = await client_1.api.post(`/posts/${postId}/comments`, data);
    return response.data;
}
async function updateComment(commentId, data) {
    const response = await client_1.api.patch(`/comments/${commentId}`, data);
    return response.data;
}
async function deleteComment(commentId) {
    await client_1.api.delete(`/comments/${commentId}`);
}
async function reactToComment(commentId, type) {
    const response = await client_1.api.post(`/comments/${commentId}/like`, { type });
    return response.data;
}
