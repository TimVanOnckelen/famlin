import { attachUploadProcessing } from '../services/uploadMetadata.js'
import { FastifyInstance } from 'fastify'
import { randomUUID } from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '../db.js'
import {
  createPostBodySchema,
  updatePostBodySchema,
  paginationQuerySchema,
  searchPostsQuerySchema,
  postInteractionBodySchema,
  parseMediaAssetPath,
} from '../types.js'
import { emitDomainEvent } from '../events.js'
import { integrationColumns } from '../services/integrationLabel.js'
import { getUserGroupIds } from '../services/groups.js'
import { requireGroupMember } from '../plugins/auth.js'
import {
  canViewPostCircle,
  getUserCircleIds,
  validateCircleTarget,
  visiblePostsWhere,
  visiblePostsWhereFor,
} from '../services/circles.js'
import { bindAssetsToScope } from '../services/uploads.js'
import {
  shapePost,
  shapePostsWithPeople,
  attachSharedWithGroups,
  mergeCrossPostActivity,
  dedupeByCrossPostId,
  dropLeadingCrossPostSiblings,
  postInclude,
} from '../services/posts.js'
import { getOnThisDayPosts } from '../services/onThisDay.js'
import { paginationArgs, paginate } from '../services/pagination.js'
import { copyMediaAssetsToUploads, CrossPostAssetCopyError } from '../services/media/copyAsset.js'
import { getPostTypeHandler, resolveAllowedPostTypes, PostTypeError } from '../services/postTypes/registry.js'
import { getT } from '../i18n/index.js'
import { assertAttachmentLimit } from '../services/settings.js'
import {
  GIFT_LIST_POST_TYPE,
  deleteOrphanedGiftListCircles,
  deleteUnusedWishPhotos,
  redactGiftListTypeData,
} from '../services/giftLists.js'

// A post's uploadedAssetUrls can include media proxy URLs (see
// routes/media.ts and the legacy routes/immich.ts) alongside normal
// /uploads/* ones — confirm each one's embedded album link actually belongs
// to *this* post's group, so a member of group A can't attach group B's
// linked album photos to a post in group A.
async function mediaUrlsBelongToGroup(urls: string[] | undefined, groupId: string): Promise<boolean> {
  if (!urls || urls.length === 0) return true

  const linkIds = [...new Set(urls.map((url) => parseMediaAssetPath(url)?.linkId).filter((id): id is string => !!id))]
  if (linkIds.length === 0) return true

  const links = await prisma.mediaAlbumLink.findMany({ where: { id: { in: linkIds } } })
  return links.length === linkIds.length && links.every((link) => link.groupId === groupId)
}

// Prisma's Json input type doesn't accept a plain JS `null` for a nullable
// Json column (it's ambiguous with "field not provided") — it needs the
// Prisma.JsonNull sentinel instead. persistedTypeData is null for
// UPDATE/MILESTONE and an object for POLL; this is the one place that
// distinction gets bridged into what prisma.post.create expects.
function toJsonInput(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null || value === undefined ? Prisma.JsonNull : (value as Prisma.InputJsonValue)
}

// The `type`/`types` filter of the list endpoints: undefined = every type,
// null = it names one that doesn't exist.
function parsePostTypes(value: string | undefined): string[] | undefined | null {
  if (value === undefined) return undefined
  const types = value.split(',')
  return types.every((type) => getPostTypeHandler(type)) ? types : null
}

export default async function postRoutes(fastify: FastifyInstance) {
  // The feed is a filter over the user's groups: `groupIds` (comma-separated)
  // selects a subset, the legacy `groupId` selects one, and neither means
  // every group the user belongs to. Whatever is requested is checked against
  // their memberships — never trust the ids alone. The optional `type` narrows
  // the same list to one post type (the Photos tab's albums section asks for
  // `type=ALBUM`), validated against the post-type registry so an unknown id
  // is a 400 rather than a silently empty page.
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { groupId, groupIds, circleIds, type, types } = request.query as {
      groupId?: string
      groupIds?: string
      circleIds?: string
      type?: string
      types?: string
    }

    const wantedTypes = parsePostTypes(types ?? type)
    if (wantedTypes === null) {
      return reply.status(400).send({ error: t('errors.unknownPostType') })
    }

    const requested = groupIds ? [...new Set(groupIds.split(',').filter(Boolean))] : groupId ? [groupId] : null

    const memberGroupIds = await getUserGroupIds(request.user!.id)

    let effectiveGroupIds: string[]
    if (requested) {
      if (requested.length === 0 || requested.some((id) => !memberGroupIds.includes(id))) {
        return reply.status(403).send({ error: t('errors.notGroupMember') })
      }
      effectiveGroupIds = requested
    } else {
      effectiveGroupIds = memberGroupIds
    }

    const { cursor, take } = paginationQuerySchema.parse(request.query)

    if (effectiveGroupIds.length === 0) {
      return { items: [], nextCursor: null }
    }

    // A cross-post's sibling rows share createdAt, so createdAt alone isn't a
    // stable order/cursor key — id breaks the tie deterministically for both
    // the page order and the "leading duplicate" check below.
    // visiblePostsWhere adds the circle narrowing on top of the group filter.
    // Every post-reading query composes with it rather than writing the
    // clause by hand, because forgetting it fails OPEN — the query would
    // quietly serve circle-private posts to the whole group.
    const myCircleIds = await getUserCircleIds(request.user!.id)

    // An optional narrowing to specific circles — what the feed's circle
    // filter chips send. Requesting a circle you're not in is a 403, never a
    // silently empty page: same rule as `groupIds`, and it keeps a
    // non-member from probing circle ids.
    const requestedCircleIds = circleIds ? [...new Set(circleIds.split(',').filter(Boolean))] : null
    if (requestedCircleIds && requestedCircleIds.some((id) => !myCircleIds.includes(id))) {
      return reply.status(403).send({ error: t('errors.notCircleMember') })
    }

    const posts = await prisma.post.findMany({
      where: {
        ...visiblePostsWhere(effectiveGroupIds, myCircleIds),
        // Narrowing to circles means ONLY those circles' posts — whole-family
        // posts are excluded, which is what makes the chip a real filter
        // rather than a no-op on top of the default view.
        ...(requestedCircleIds ? { circleId: { in: requestedCircleIds } } : {}),
        ...(wantedTypes ? { type: { in: wantedTypes } } : {}),
      },
      include: postInclude(request.user!.id),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...paginationArgs({ cursor, take }),
    })

    const { items, nextCursor } = paginate(posts, take)

    // A cursor can land in the middle of a cross-post's sibling group (they
    // share createdAt) — drop any of THIS page's leading rows that share the
    // cursor post's crossPostId, since those siblings were already shown on
    // the previous page.
    let deduped = items
    if (cursor) {
      const cursorPost = await prisma.post.findUnique({ where: { id: cursor }, select: { crossPostId: true } })
      if (cursorPost?.crossPostId) {
        deduped = dropLeadingCrossPostSiblings(deduped, cursorPost.crossPostId)
      }
    }
    deduped = dedupeByCrossPostId(deduped)

    return { items: await shapePostsWithPeople(deduped, request.user!.id), nextCursor }
  })

  // Registered before /:id so "search"/"on-this-day" aren't swallowed by the
  // dynamic :id param route.
  //
  // Both endpoints below are scoped to a single groupId, and cross-post
  // creation (POST / above) creates at most one Post row per distinct target
  // group — so a given crossPostId can never appear twice within one group's
  // results, and dedupeByCrossPostId is a defensive no-op here today (unlike
  // GET / and GET /favorites, which span every group a member belongs to and
  // genuinely need it). Kept anyway so a future change that lets either
  // endpoint span multiple groups doesn't silently reopen the duplicate-post
  // privacy leak GET / already guards against.
  fastify.get('/search', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const { groupId, q, types, cursor, take } = searchPostsQuerySchema.parse(request.query)
    const wantedTypes = parsePostTypes(types)
    if (wantedTypes === null) {
      return reply.status(400).send({ error: getT(request)('errors.unknownPostType') })
    }

    if (await requireGroupMember(request, reply, groupId)) return

    // AND-composed rather than merged: visiblePostsWhere already uses OR for
    // the circle clause, so spreading it next to this OR would silently
    // replace one of them and turn search into a circle-privacy leak.
    const posts = await prisma.post.findMany({
      where: {
        AND: [
          await visiblePostsWhereFor([groupId], request.user!.id),
          {
            OR: [
              { content: { contains: q, mode: 'insensitive' } },
              { milestoneTag: { contains: q, mode: 'insensitive' } },
            ],
          },
          ...(wantedTypes ? [{ type: { in: wantedTypes } }] : []),
        ],
      },
      include: postInclude(request.user!.id),
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...paginationArgs({ cursor, take }),
    })

    const { items, nextCursor } = paginate(posts, take)
    const deduped = dedupeByCrossPostId(items)
    return { items: await shapePostsWithPeople(deduped, request.user!.id), nextCursor }
  })

  fastify.get('/on-this-day', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { groupId } = request.query as { groupId?: string }
    if (!groupId) return reply.status(400).send({ error: t('errors.groupIdRequired') })

    if (await requireGroupMember(request, reply, groupId)) return

    const posts = await getOnThisDayPosts(groupId)
    if (posts.length === 0) return { items: [] }

    const full = await prisma.post.findMany({
      where: {
        AND: [{ id: { in: posts.map((p) => p.id) } }, await visiblePostsWhereFor([groupId], request.user!.id)],
      },
      include: postInclude(request.user!.id),
    })
    const byId = new Map(full.map((p) => [p.id, p]))
    const ordered = posts.map((p) => byId.get(p.id)).filter((p): p is NonNullable<typeof p> => !!p)
    const deduped = dedupeByCrossPostId(ordered)

    return { items: await shapePostsWithPeople(deduped, request.user!.id) }
  })

  fastify.get('/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { id } = request.params as { id: string }

    const post = await prisma.post.findUnique({
      where: { id },
      include: postInclude(request.user!.id),
    })

    if (!post) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    if (await requireGroupMember(request, reply, post.groupId)) return

    // 404, not 403: a circle is fully private, so a group member outside it
    // must not be able to confirm the post exists at all.
    if (!(await canViewPostCircle(post.circleId, request.user!.id))) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    const [shaped] = await shapePostsWithPeople([post], request.user!.id)
    return shaped
  })

  // A create repeated with the same idempotencyKey (a client retrying after
  // a lost response) gets the post it already made, shaped exactly like the
  // original response. Looked up only after the membership checks, so a key
  // never reveals anything about a group the caller can't post in.
  async function findIdempotentPost(userId: string, idempotencyKey: string) {
    const posts = await prisma.post.findMany({
      where: { authorId: userId, idempotencyKey },
      include: postInclude(userId),
      orderBy: { id: 'asc' },
    })
    if (posts.length === 0) return null
    const [first] = posts
    return (
      await attachUploadProcessing([
        {
          ...shapePost(first, userId),
          people: [],
          ...(first.crossPostId
            ? { sharedWithGroups: posts.map((p) => ({ id: p.group.id, name: p.group.name })) }
            : {}),
        },
      ])
    )[0]
  }

  // Two concurrent creates with the same key: the loser hits the unique
  // index and returns the winner's post instead.
  async function createOnce<T>(userId: string, idempotencyKey: string | undefined, create: () => Promise<T>) {
    try {
      return { created: await create() }
    } catch (err) {
      if (idempotencyKey && err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
        const existing = await findIdempotentPost(userId, idempotencyKey)
        if (existing) return { existing }
      }
      throw err
    }
  }

  fastify.post('/', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const body = createPostBodySchema.parse(request.body)
    await assertAttachmentLimit(body.uploadedAssetUrls?.length ?? 0)

    // Cross-posting: `groupIds` (1–20) fans one write out into one Post row
    // per target group, all sharing a crossPostId — the legacy single
    // `groupId` shape still works unchanged (targets.length === 1 below).
    const targets = [...new Set(body.groupIds ?? [body.groupId!])]

    for (const groupId of targets) {
      if (await requireGroupMember(request, reply, groupId)) return
    }

    const idempotencyKey = body.idempotencyKey
    if (idempotencyKey) {
      const existing = await findIdempotentPost(request.user!.id, idempotencyKey)
      if (existing) return existing
    }

    // Circle targeting. The schema already guarantees a circleId never
    // arrives alongside cross-posting, so there is exactly one target group
    // to validate against here. All three failure reasons collapse to the
    // same 403 on purpose: a circle is fully private, so a non-member must
    // not be able to distinguish "not yours" from "doesn't exist" and probe
    // for circles they can't see.
    let circleId = body.circleId ?? null
    if (circleId && (await validateCircleTarget(circleId, targets[0], request.user!.id))) {
      return reply.status(403).send({ error: t('errors.notCircleMember') })
    }

    // Custom post types (services/postTypes/registry.ts): look up the
    // handler for the requested type, validate/transform its typeData if it
    // sends any, and persist the SAME resulting typeData onto every sibling
    // row below (single-group and cross-post branches both use it) — a
    // poll's option ids are shared across siblings, which is fine and
    // intended (see the spec this was built from).
    const postTypeHandler = getPostTypeHandler(body.type)
    if (!postTypeHandler) {
      return reply.status(400).send({ error: t('errors.unknownPostType') })
    }

    // EVERY target group must allow this post type (Group.allowedPostTypes,
    // resolved so an empty array means "all types") — checked before any row
    // is created, so a cross-post where even one target group disallows the
    // type creates zero sibling rows. Creation-time only: existing posts of
    // a later-disallowed type stay visible.
    const targetGroups = await prisma.group.findMany({
      where: { id: { in: targets } },
      select: { allowedPostTypes: true },
    })
    if (targetGroups.some((group) => !resolveAllowedPostTypes(group).includes(body.type))) {
      return reply.status(403).send({ error: t('errors.postTypeNotAllowed') })
    }

    let parsedTypeData: unknown
    if (postTypeHandler.typeDataSchema) {
      const result = postTypeHandler.typeDataSchema.safeParse(body.typeData)
      if (!result.success) {
        return reply.status(400).send({ error: t('errors.invalidPostTypeData') })
      }
      parsedTypeData = result.data
    } else if (body.typeData !== undefined) {
      // A type with no typeDataSchema (UPDATE, MILESTONE) accepts no
      // typeData at all.
      return reply.status(400).send({ error: t('errors.invalidPostTypeData') })
    }

    try {
      await postTypeHandler.validateCreate?.({
        content: body.content,
        typeData: parsedTypeData,
        authorId: request.user!.id,
        targetGroupIds: targets,
      })
    } catch (err) {
      if (err instanceof PostTypeError) {
        return reply.status(400).send({ error: t(`errors.${err.code}`) })
      }
      throw err
    }

    const persistedTypeData =
      postTypeHandler.transformCreate?.(parsedTypeData, { authorId: request.user!.id }) ?? parsedTypeData ?? null

    if (targets.length === 1) {
      const groupId = targets[0]

      if (!(await mediaUrlsBelongToGroup(body.uploadedAssetUrls, groupId))) {
        return reply.status(400).send({ error: t('errors.assetNotFoundOnPost') })
      }

      // A type with its own hidden audience (GIFT_LIST) creates that circle
      // in the same transaction as the post, so neither can exist without
      // the other. It can't also target a client-chosen circle.
      if (postTypeHandler.createAudience && circleId) {
        return reply.status(400).send({ error: t('errors.invalidPostTypeData') })
      }

      const outcome = await createOnce(request.user!.id, idempotencyKey, () =>
        prisma.$transaction(async (tx) => {
          if (postTypeHandler.createAudience) {
            circleId = await postTypeHandler.createAudience({
              tx,
              groupId,
              authorId: request.user!.id,
              typeData: parsedTypeData,
            })
          }
          return tx.post.create({
            data: {
              authorId: request.user!.id,
              groupId,
              content: body.content,
              type: body.type,
              typeData: toJsonInput(persistedTypeData),
              milestoneTag: body.milestoneTag,
              uploadedAssetUrls: body.uploadedAssetUrls || [],
              latitude: body.latitude,
              longitude: body.longitude,
              locationName: body.locationName,
              circleId,
              idempotencyKey,
              ...integrationColumns(request.via),
            },
            include: postInclude(request.user!.id),
          })
        })
      )
      if ('existing' in outcome) return outcome.existing
      const post = outcome.created

      // Bind this post's photos to its audience so /uploads/* can authorize
      // them (see services/uploads.ts): this group's members, narrowed to
      // the circle's when it has one.
      await bindAssetsToScope(
        [...(body.uploadedAssetUrls ?? []), ...(postTypeHandler.collectAssets?.(persistedTypeData) ?? [])],
        { groupIds: [groupId], circleId },
        request.user!.id
      )

      // Handlers run fire-and-forget (see events.ts), so fanning out
      // push/email to the group can't hold the response or fail post
      // creation.
      emitDomainEvent('post.created', {
        posts: [{ postId: post.id, groupId: post.group.id, groupName: post.group.name }],
        authorId: request.user!.id,
        authorName: post.author.name,
        content: post.content,
        type: post.type,
        milestoneTag: post.milestoneTag,
        circleId: post.circleId,
      })

      // people: [] unenriched — a freshly created post can't wait on an
      // Immich person-tag crawl before the client sees its own post; the
      // next feed fetch will carry real tags for it.
      return (await attachUploadProcessing([{ ...shapePost(post, request.user!.id), people: [] }]))[0]
    }

    // Cross-post: a linked-album asset is only readable through the
    // MediaAlbumLink it came from, which belongs to exactly one group — copy
    // each such asset's bytes into a plain /uploads/ file (readable by every
    // target group) before fanning out. mediaUrlsBelongToGroup's per-group
    // check doesn't apply here: copyMediaAssetsToUploads does the equivalent
    // authorization check against every target group instead.
    let assetUrls = body.uploadedAssetUrls ?? []
    const mediaUrls = assetUrls.filter((url) => parseMediaAssetPath(url) !== null)
    if (mediaUrls.length > 0) {
      try {
        const copied = await copyMediaAssetsToUploads(mediaUrls, targets, request.user!.id)
        assetUrls = assetUrls.map((url) => copied.get(url) ?? url)
      } catch (err) {
        if (err instanceof CrossPostAssetCopyError) {
          return reply
            .status(err.code === 'forbidden' ? 400 : 502)
            .send({ error: t('errors.crossPostAssetCopyFailed') })
        }
        throw err
      }
    }

    const crossPostId = randomUUID()
    // One shared Date so every sibling's createdAt matches exactly (the feed
    // dedup logic relies on siblings sorting adjacently).
    const createdAt = new Date()

    const crossOutcome = await createOnce(request.user!.id, idempotencyKey, () =>
      prisma.$transaction(
        targets.map((groupId) =>
          prisma.post.create({
            data: {
              authorId: request.user!.id,
              groupId,
              content: body.content,
              type: body.type,
              typeData: toJsonInput(persistedTypeData),
              milestoneTag: body.milestoneTag,
              uploadedAssetUrls: assetUrls,
              latitude: body.latitude,
              longitude: body.longitude,
              locationName: body.locationName,
              crossPostId,
              createdAt,
              idempotencyKey,
              ...integrationColumns(request.via),
            },
            include: postInclude(request.user!.id),
          })
        )
      )
    )
    if ('existing' in crossOutcome) return crossOutcome.existing
    const createdPosts = crossOutcome.created

    // Cross-posts are never circle-scoped (the body schema rejects the
    // combination), so their assets are readable by every target group.
    await bindAssetsToScope(
      [...assetUrls, ...(postTypeHandler.collectAssets?.(persistedTypeData) ?? [])],
      { groupIds: targets },
      request.user!.id
    )

    emitDomainEvent('post.created', {
      posts: createdPosts.map((p) => ({ postId: p.id, groupId: p.group.id, groupName: p.group.name })),
      authorId: request.user!.id,
      authorName: createdPosts[0].author.name,
      content: createdPosts[0].content,
      type: createdPosts[0].type,
      milestoneTag: createdPosts[0].milestoneTag,
      // Cross-posts can never be circle-scoped (see createPostBodySchema).
      circleId: null,
    })

    // The response mirrors the single-group shape (first target group's
    // post), plus sharedWithGroups — this only ever appears for the author,
    // which the creator always is (see the privacy rule on shapePost).
    const first = createdPosts[0]
    return (
      await attachUploadProcessing([
        {
          ...shapePost(first, request.user!.id),
          people: [],
          sharedWithGroups: createdPosts.map((p) => ({ id: p.group.id, name: p.group.name })),
        },
      ])
    )[0]
  })

  fastify.patch('/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { id } = request.params as { id: string }
    const body = updatePostBodySchema.parse(request.body)

    const post = await prisma.post.findUnique({ where: { id } })

    if (!post) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    const isAuthor = post.authorId === request.user!.id
    if (!isAuthor && !request.user!.isAdmin) {
      return reply.status(403).send({ error: t('errors.notAuthorized') })
    }

    if (isAuthor) {
      // Editing writes into the group, so it requires *current* membership — a
      // removed member's old posts stay visible but they can't keep editing them.
      if (await requireGroupMember(request, reply, post.groupId)) return
    } else if (!(await canViewPostCircle(post.circleId, request.user!.id))) {
      // An admin moderating someone else's post gets the same reach as admin
      // delete below: any group, but never a circle they aren't in (404, so
      // the circle's existence can't be probed).
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }
    await assertAttachmentLimit(body.uploadedAssetUrls?.length ?? 0, post.uploadedAssetUrls.length)

    // Only the author's own edit fans out to cross-posted siblings. An admin
    // moderating stays single-row and group-scoped, exactly like admin delete
    // below, so it falls through to the plain single-post update.
    if (post.crossPostId && isAuthor) {
      // Cross-posted: every sibling shares identical content, so an edit
      // applies to all of them at once. A linked-album asset in the edit
      // must be authorized against every sibling's group, not just this
      // row's own — mirrors the copy step in POST / above.
      const siblingGroupIds = (
        await prisma.post.findMany({ where: { crossPostId: post.crossPostId }, select: { groupId: true } })
      ).map((s) => s.groupId)

      let uploadedAssetUrls = body.uploadedAssetUrls
      if (uploadedAssetUrls) {
        const mediaUrls = uploadedAssetUrls.filter((url) => parseMediaAssetPath(url) !== null)
        if (mediaUrls.length > 0) {
          try {
            const copied = await copyMediaAssetsToUploads(mediaUrls, siblingGroupIds, request.user!.id)
            uploadedAssetUrls = uploadedAssetUrls.map((url) => copied.get(url) ?? url)
          } catch (err) {
            if (err instanceof CrossPostAssetCopyError) {
              return reply
                .status(err.code === 'forbidden' ? 400 : 502)
                .send({ error: t('errors.crossPostAssetCopyFailed') })
            }
            throw err
          }
        }
      }

      const editedRows = await prisma.post.findMany({
        where: { crossPostId: post.crossPostId, authorId: request.user!.id },
        select: { id: true, groupId: true },
      })
      await prisma.post.updateMany({
        where: { crossPostId: post.crossPostId, authorId: request.user!.id },
        data: {
          content: body.content,
          milestoneTag: body.milestoneTag,
          editedAt: new Date(),
          ...('latitude' in body
            ? { latitude: body.latitude, longitude: body.longitude, locationName: body.locationName }
            : {}),
          ...(uploadedAssetUrls ? { uploadedAssetUrls } : {}),
        },
      })

      // Cross-posts are never circle-scoped, so any newly added photo is
      // readable by every sibling's group.
      if (uploadedAssetUrls) {
        await bindAssetsToScope(uploadedAssetUrls, { groupIds: siblingGroupIds }, request.user!.id)
      }

      const current = await prisma.post.findUnique({
        where: { id },
        include: postInclude(request.user!.id),
      })
      const [merged] = await mergeCrossPostActivity([current!], request.user!.id)
      const [shaped] = await attachSharedWithGroups([shapePost(merged, request.user!.id)], [current!], request.user!.id)
      emitDomainEvent('post.updated', {
        posts: editedRows.map((r) => ({ postId: r.id, groupId: r.groupId })),
        type: post.type,
        circleId: post.circleId,
        actorId: request.user!.id,
      })

      // Same reasoning as the non-cross-post branch below — don't make an
      // edit wait on Immich.
      return (await attachUploadProcessing([{ ...shaped, people: [] }]))[0]
    }

    // A linked-album asset added by the edit has to be authorized against this
    // post's group exactly like a new post's would be — mirrors POST / above.
    // (The cross-post branch's copyMediaAssetsToUploads does the equivalent
    // check against every sibling group instead.)
    if (!(await mediaUrlsBelongToGroup(body.uploadedAssetUrls, post.groupId))) {
      return reply.status(400).send({ error: t('errors.assetNotFoundOnPost') })
    }

    // Removing a photo leaves any comment pinned to it (Comment.assetUrl)
    // behind rather than deleting it — the text someone wrote is theirs, and
    // it still shows in the post's main comment list.
    const updated = await prisma.post.update({
      where: { id },
      data: {
        content: body.content,
        milestoneTag: body.milestoneTag,
        editedAt: new Date(),
        ...('latitude' in body
          ? { latitude: body.latitude, longitude: body.longitude, locationName: body.locationName }
          : {}),
        ...(body.uploadedAssetUrls ? { uploadedAssetUrls: body.uploadedAssetUrls } : {}),
      },
      include: postInclude(request.user!.id),
    })

    // An edit can introduce photos that were uploaded after the post was
    // created, so bind those to this post's existing audience. Photos the
    // post already had are bound already and are left untouched (see
    // bindAssetsToScope).
    if (body.uploadedAssetUrls) {
      await bindAssetsToScope(
        body.uploadedAssetUrls,
        { groupIds: [updated.groupId], circleId: updated.circleId },
        request.user!.id
      )
    }

    emitDomainEvent('post.updated', {
      posts: [{ postId: updated.id, groupId: updated.groupId }],
      type: updated.type,
      circleId: updated.circleId,
      actorId: request.user!.id,
    })

    // Same reasoning as POST / above — don't make an edit wait on Immich.
    const [merged] = await mergeCrossPostActivity([updated], request.user!.id)
    // Preserve gift-list privacy while attaching asynchronous media status.
    return (
      await attachUploadProcessing([
        { ...redactGiftListTypeData(shapePost(merged, request.user!.id), request.user!.id), people: [] },
      ])
    )[0]
  })

  fastify.delete('/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { id } = request.params as { id: string }

    const post = await prisma.post.findUnique({ where: { id } })

    if (!post) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    if (post.authorId !== request.user!.id && !request.user!.isAdmin) {
      return reply.status(403).send({ error: t('errors.notAuthorized') })
    }

    // Admins are NOT implicit members of every circle (see services/circles.ts):
    // the isAdmin bypass above lets them moderate group content, but a
    // circle-private post is out of reach unless they're in that circle. The
    // only admin route to it is deleting the whole circle, which reports its
    // post count first (routes/admin.ts).
    if (post.authorId !== request.user!.id && !(await canViewPostCircle(post.circleId, request.user!.id))) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    // A gift list's wish photos go with it (collected before the cascade).
    const wishPhotos =
      post.type === GIFT_LIST_POST_TYPE
        ? (await prisma.giftListItem.findMany({ where: { postId: id }, select: { photoUrl: true } })).map(
            (i) => i.photoUrl
          )
        : []

    // Only the author's OWN delete fans out to every cross-posted sibling.
    // An admin moderating content (post.authorId !== request.user!.id, only
    // reachable via the isAdmin bypass above) always stays single-row and
    // group-scoped — an admin may not even be a member of a sibling's other
    // groups, and moderation is deliberately per-group (see admin.ts).
    let deletedRows = [{ id: post.id, groupId: post.groupId }]
    if (post.crossPostId && post.authorId === request.user!.id) {
      // Captured before the delete: the rows can't be looked up afterwards.
      deletedRows = await prisma.post.findMany({
        where: { crossPostId: post.crossPostId, authorId: request.user!.id },
        select: { id: true, groupId: true },
      })
      await prisma.post.deleteMany({ where: { crossPostId: post.crossPostId, authorId: request.user!.id } })
    } else {
      await prisma.post.delete({ where: { id } })
    }
    emitDomainEvent('post.deleted', {
      posts: deletedRows.map((r) => ({ postId: r.id, groupId: r.groupId })),
      type: post.type,
      circleId: post.circleId,
      actorId: request.user!.id,
    })
    // A GIFT_LIST post's hidden audience circle exists only for it.
    if (post.type === GIFT_LIST_POST_TYPE) {
      await deleteOrphanedGiftListCircles()
      await deleteUnusedWishPhotos(wishPhotos)
    }

    return { success: true }
  })

  // A post-type-specific action — poll voting, TRIP check-ins/closing, RSVPs
  // etc. later (see services/postTypes/). This route itself emits no domain
  // event (deliberate: no vote notifications in v1) — a handler that DOES
  // want one emits it itself from inside interact() (trip.ts's checkin emits
  // comment.created). This route does not fan out to cross-posted siblings
  // itself — a poll vote only ever applies to the one sibling row the caller
  // can see — but a handler whose interaction semantically spans siblings
  // (trip.ts's checkin/close/setTravelers) fans out internally via the
  // crossPostId it receives.
  fastify.post('/:postId/interactions', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const t = getT(request)
    const { postId } = request.params as { postId: string }
    const { key, value } = postInteractionBodySchema.parse(request.body)

    const post = await prisma.post.findUnique({
      where: { id: postId },
      include: { group: { select: { name: true } } },
    })

    if (!post) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    if (await requireGroupMember(request, reply, post.groupId)) return

    // Voting on a circle-private poll, or checking in to a circle-private
    // trip, is reading and writing that post — a group member outside the
    // circle gets the same 404 the post itself would give them.
    if (!(await canViewPostCircle(post.circleId, request.user!.id))) {
      return reply.status(404).send({ error: t('errors.postNotFound') })
    }

    const postTypeHandler = getPostTypeHandler(post.type)
    if (!postTypeHandler?.interact) {
      return reply.status(400).send({ error: t('errors.invalidInteraction') })
    }

    try {
      await postTypeHandler.interact({
        post: {
          id: post.id,
          typeData: post.typeData,
          authorId: post.authorId,
          groupId: post.groupId,
          groupName: post.group.name,
          crossPostId: post.crossPostId,
          circleId: post.circleId,
        },
        userId: request.user!.id,
        via: request.via ?? null,
        key,
        value,
      })
    } catch (err) {
      if (err instanceof PostTypeError) {
        return reply.status(400).send({ error: t(`errors.${err.code}`) })
      }
      throw err
    }

    // Full shaped + enriched post (same shape as GET /:id) so the client can
    // refresh its view of the post in one round trip.
    const updated = await prisma.post.findUnique({
      where: { id: postId },
      include: postInclude(request.user!.id),
    })
    const [shaped] = await shapePostsWithPeople([updated!], request.user!.id)
    return shaped
  })
}
