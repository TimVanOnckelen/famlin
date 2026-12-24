import { FastifyInstance } from 'fastify'
import { prisma } from '../db.js'
import {
  createCommentBodySchema,
  listCommentsQuerySchema,
  normalizeCommentAttachments,
  updateCommentBodySchema,
} from '../types.js'
import { emitDomainEvent } from '../events.js'
import { integrationColumns } from '../services/integrationLabel.js'
import { requireGroupMember } from '../plugins/auth.js'
import {
  filterThreadByKind,
  mergedPostComments,
  paginatedPostComments,
  resolveThreadRootId,
  shapeComment,
} from '../services/comments.js'
import { visibleSiblingPostIds } from '../services/crossPosts.js'
import { getT } from '../i18n/index.js'
import { handlerCommentSiblingKey } from '../services/postTypes/registry.js'
import { canViewPostCircle } from '../services/circles.js'
import { bindAssetsToScope } from '../services/uploads.js'
import { assertAttachmentLimit } from '../services/settings.js'

export default async function commentRoutes(fastify: FastifyInstance) {
  fastify.get('/posts/:postId/comments', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { postId } = request.params as { postId: string }
    const { assetUrl, cursor, take, kind } = listCommentsQuerySchema.parse(request.query)

    const post = await prisma.post.findUnique({ where: { id: postId } })

    if (!post) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    if (await requireGroupMember(request, reply, post.groupId)) return

    // A circle-private post is invisible to group members outside it — same
    // 404 the post itself returns, so its existence can't be probed here.
    if (!(await canViewPostCircle(post.circleId, request.user!.id))) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    // A cross-post's thread is merged across the siblings the caller can see
    // (see services/crossPosts.ts) — each comment still lives on its own
    // family's copy, but is reported under this postId.
    const siblingPostIds = await visibleSiblingPostIds(post, request.user!.id)
    const where = assetUrl !== undefined ? { assetUrl } : {}
    const include = {
      author: { select: { id: true, name: true, avatarUrl: true } },
      _count: { select: { likes: true } },
      likes: { select: { type: true, userId: true } },
    }

    // Paginated (issue #130, server feature `paginatedComments`): newest
    // top-level comments first, each with its whole reply thread. Opt-in, so
    // already-installed clients that send neither param keep the bare array.
    // `kind` (issue #494) keeps only threads whose top-level comment is of
    // that kind, replies included; `totalCount` counts the matching threads.
    if (cursor !== undefined || take !== undefined) {
      const page = await paginatedPostComments(postId, siblingPostIds, where, include, {
        cursor,
        take: take ?? 30,
        kind,
      })
      return {
        items: page.items.map((comment) => shapeComment(comment, request.user!.id)),
        nextCursor: page.nextCursor,
        totalCount: page.totalCount,
      }
    }

    // Legacy bare array: `kind` filters it by the same root rule.
    const comments = filterThreadByKind(await mergedPostComments(postId, siblingPostIds, where, include), kind)
    return comments.map((comment) => shapeComment(comment, request.user!.id))
  })

  fastify.post('/posts/:postId/comments', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { postId } = request.params as { postId: string }
    const body = createCommentBodySchema.parse(request.body)
    await assertAttachmentLimit(normalizeCommentAttachments(body).length)

    const post = await prisma.post.findUnique({
      where: { id: postId },
      include: { group: { select: { id: true, name: true } } },
    })

    if (!post) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    if (await requireGroupMember(request, reply, post.groupId)) return

    // A circle-private post is invisible to group members outside it — same
    // 404 the post itself returns, so its existence can't be probed here.
    if (!(await canViewPostCircle(post.circleId, request.user!.id))) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    let assetUrl = body.assetUrl
    // Where the comment is stored: this post, except for a reply to a comment
    // left on another cross-post sibling the caller can see (the merged
    // thread shows it under this post, see GET above) — the reply then joins
    // that comment's own family copy, so its thread stays together for the
    // family it was started in.
    let target = post
    // The thread's top-level comment, which is what a reply is stored under
    // even when the client names another reply (see resolveThreadRootId).
    let parentId: string | undefined

    if (body.parentId) {
      const parent = await prisma.comment.findUnique({ where: { id: body.parentId } })
      if (!parent) {
        return reply.status(404).send({ error: t('errors.parentCommentNotFound') })
      }
      if (parent.postId !== postId) {
        const siblingIds = await visibleSiblingPostIds(post, request.user!.id)
        if (!siblingIds.includes(parent.postId)) {
          return reply.status(404).send({ error: t('errors.parentCommentNotFound') })
        }
        target = await prisma.post.findUniqueOrThrow({
          where: { id: parent.postId },
          include: { group: { select: { id: true, name: true } } },
        })
      }
      // A reply stays attached to whatever the thread it's replying to is
      // pinned to (a specific photo, or the post itself) — the client can't
      // override that.
      assetUrl = parent.assetUrl ?? undefined
      parentId = await resolveThreadRootId(parent)
    } else if (assetUrl && !post.uploadedAssetUrls.includes(assetUrl)) {
      return reply.status(400).send({ error: t('errors.assetNotFoundOnPost') })
    }

    // attachmentUrls is the real column; attachmentUrl keeps mirroring its
    // first entry so clients built before multi-attachment comments still
    // render (the first photo of) a multi-photo comment.
    const attachmentUrls = normalizeCommentAttachments(body)

    const comment = await prisma.comment.create({
      data: {
        postId: target.id,
        authorId: request.user!.id,
        content: body.content?.trim() ?? '',
        parentId,
        assetUrl,
        attachmentUrl: attachmentUrls[0] ?? null,
        attachmentUrls,
        ...integrationColumns(request.via),
      },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        _count: { select: { likes: true } },
        likes: { select: { type: true, userId: true } },
      },
    })

    // A comment's own photos inherit the post's audience: its group, and its
    // circle if it has one — a photo replied onto a circle-private post must
    // not be readable family-wide.
    await bindAssetsToScope(attachmentUrls, { groupIds: [target.groupId], circleId: target.circleId }, request.user!.id)

    // Handlers run fire-and-forget (see events.ts) — the notifications
    // subscriber decides who in the thread gets told (and re-validates the
    // client-supplied mention ids against current group membership).
    emitDomainEvent('comment.created', {
      commentId: comment.id,
      postId: target.id,
      postAuthorId: target.authorId,
      groupId: target.groupId,
      groupName: target.group.name,
      authorId: request.user!.id,
      authorName: comment.author.name,
      content: comment.content,
      hasAttachment: comment.attachmentUrls.length > 0,
      parentId: comment.parentId,
      mentionedUserIds: body.mentionedUserIds ?? [],
      // Always null here — the public route's body schema doesn't accept a
      // client-sent metadata field (see createCommentBodySchema in types.ts).
      metadata: comment.metadata,
    })

    // A brand new comment has no likes yet, so this is the same shape as the
    // hand-built { likeCount: 0, likedByMe: false, myReaction: null,
    // reactions: {} } object it replaces — just routed through the same
    // shapeComment every other comment-returning endpoint uses.
    // Reported under the requested post, like the merged thread it joins.
    return shapeComment({ ...comment, postId }, request.user!.id)
  })

  fastify.patch('/comments/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { id } = request.params as { id: string }
    const body = updateCommentBodySchema.parse(request.body)

    const comment = await prisma.comment.findUnique({
      where: { id },
      include: { post: { select: { groupId: true, crossPostId: true, circleId: true } } },
    })

    if (!comment) {
      return reply.status(404).send({ error: t('errors.commentNotFound') })
    }

    if (comment.authorId !== request.user!.id) {
      return reply.status(403).send({ error: t('errors.notAuthorized') })
    }

    // Editing writes into the group, so it requires *current* membership.
    if (await requireGroupMember(request, reply, comment.post.groupId)) return

    // A circle-private post is invisible to group members outside it — same
    // 404 the post itself returns, so its existence can't be probed here.
    if (!(await canViewPostCircle(comment.post.circleId, request.user!.id))) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }
    await assertAttachmentLimit(normalizeCommentAttachments(body).length, comment.attachmentUrls.length)

    const editedAt = new Date()

    // Attachments are replaced wholesale when the client sends them and left
    // untouched when it doesn't, so a text-only edit (every pre-existing
    // client) never has to resend the photo list.
    const attachmentsProvided = body.attachmentUrls !== undefined || body.attachmentUrl !== undefined
    const attachmentUrls = attachmentsProvided ? normalizeCommentAttachments(body) : comment.attachmentUrls
    const content = body.content === undefined ? comment.content : body.content.trim()

    // A handler-authored comment keeps its photos in metadata.photoUrls, not
    // attachmentUrls (services/postTypes/trip.ts, album.ts) — rewriting the
    // column here would leave the real photos in place while desyncing the
    // aggregates enrichPosts computes from them. Those types edit their own
    // photos through their own interactions, so reject it outright rather
    // than half-applying it. Their text still edits (and fans out) below.
    if (attachmentsProvided && comment.metadata !== null) {
      return reply.status(400).send({ error: t('errors.commentAttachmentsNotEditable') })
    }

    // The same "content or attachments" rule createCommentBodySchema enforces,
    // but checked against the resulting row: an edit may send only one of the
    // two fields, so neither the body nor the stored comment alone says
    // whether the comment is about to end up empty. Skipped for a
    // handler-authored comment, whose emptiness its own handler defines
    // (a TRIP check-in is a place, with text and photos both optional).
    if (comment.metadata === null && !content && attachmentUrls.length === 0) {
      return reply.status(400).send({ error: t('errors.commentContentRequired') })
    }

    // A handler-authored Comment (a TRIP check-in, an ALBUM photo
    // contribution) on a cross-posted post exists as one copy per sibling
    // post, all sharing a stable correlation id in metadata (services/
    // postTypes/*.ts; see handlerCommentSiblingKey). This route is already
    // author-only (see the check above), so editing one copy must fan the
    // SAME content out to every sibling copy (INCLUDING this one, via one
    // updateMany) — otherwise the caption/text diverges across groups.
    // Mirrors the author-delete fan-out below.
    const siblingKey = handlerCommentSiblingKey(comment.metadata)
    if (siblingKey && comment.post.crossPostId) {
      const siblingIds = (
        await prisma.post.findMany({ where: { crossPostId: comment.post.crossPostId }, select: { id: true } })
      ).map((p) => p.id)
      await prisma.comment.updateMany({
        where: {
          postId: { in: siblingIds },
          authorId: comment.authorId,
          metadata: { path: siblingKey.path, equals: siblingKey.value },
        },
        data: { content, editedAt },
      })
    } else {
      await prisma.comment.update({
        where: { id },
        data: {
          content,
          editedAt,
          // attachmentUrl keeps mirroring the array's first entry, same as on
          // create — a client built before multi-attachment comments still
          // renders (the first photo of) an edited comment.
          ...(attachmentsProvided ? { attachmentUrl: attachmentUrls[0] ?? null, attachmentUrls } : {}),
        },
      })
    }

    const updated = await prisma.comment.findUniqueOrThrow({
      where: { id },
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        _count: { select: { likes: true } },
        likes: { select: { type: true, userId: true } },
      },
    })

    return shapeComment(updated, request.user!.id)
  })

  fastify.delete('/comments/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { id } = request.params as { id: string }

    const comment = await prisma.comment.findUnique({
      where: { id },
      include: { post: { select: { crossPostId: true } } },
    })

    if (!comment) {
      return reply.status(404).send({ error: t('errors.commentNotFound') })
    }

    if (comment.authorId !== request.user!.id && !request.user!.isAdmin) {
      return reply.status(403).send({ error: t('errors.notAuthorized') })
    }

    // A handler-authored Comment (a TRIP check-in, an ALBUM photo
    // contribution) on a cross-posted post exists as one copy per sibling
    // post, all sharing a stable correlation id in metadata (see
    // handlerCommentSiblingKey). When the AUTHOR deletes theirs, remove every
    // copy — mirroring how an author's post DELETE fans out to siblings
    // (routes/posts.ts). An admin moderating someone else's stays per-group
    // (single row), consistent with admin post moderation.
    const siblingKey = handlerCommentSiblingKey(comment.metadata)
    if (comment.authorId === request.user!.id && siblingKey && comment.post.crossPostId) {
      const siblingIds = (
        await prisma.post.findMany({ where: { crossPostId: comment.post.crossPostId }, select: { id: true } })
      ).map((p) => p.id)
      await prisma.comment.deleteMany({
        where: {
          postId: { in: siblingIds },
          authorId: comment.authorId,
          metadata: { path: siblingKey.path, equals: siblingKey.value },
        },
      })
    } else {
      await prisma.comment.delete({ where: { id } })
    }

    return { success: true }
  })
}
