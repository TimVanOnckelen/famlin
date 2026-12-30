import { z } from 'zod'
import { withIds } from '../services/navLinks.js'
import { adminThemes, DEFAULT_THEME_ID, getRegistry, getThemeConfig, isKnownTheme } from '../services/themes.js'
import { storageStatus, startStorageMigration, StorageMigrationError } from '../services/storage/migration.js'
import { FastifyInstance } from 'fastify'
import { prisma } from '../db.js'
import { emitDomainEvent } from '../events.js'
import { invalidateSessionCache, requireAdmin, requireAdminSession } from '../plugins/auth.js'
import { removeTwoFactor } from '../services/twoFactor.js'
import { deleteAllPasskeys, passkeyOrigin } from '../services/passkeys.js'
import {
  applySecretWriteRules,
  getAllSettings,
  getImmichSettings,
  redactSettings,
  updateSettings,
} from '../services/settings.js'
import {
  addCircleMember,
  assertKnownPostTypes,
  createCircle,
  createInvite,
  deleteCircle,
  listCircles,
  listInvites,
  removeCircleMember,
  removeGroupMember,
  revokeInvite,
  setMemberRole,
  updateCircle,
  updateGroup,
} from '../services/familyManagement.js'
import { resendPostPush, PushNotificationError } from '../services/notifications.js'
import { paginationArgs, paginate } from '../services/pagination.js'
import { isRecordNotFound, isUniqueConstraintViolation } from '../utils/prismaErrors.js'
import { testImmichConnection } from '../services/media/immich.js'
import { getMediaProvider, mediaErrorKey, mediaErrorStatus, MediaProviderError } from '../services/media/registry.js'
import { mirrorAlbumPeopleCatalog } from '../services/media/mirrorPeople.js'
import { MIRROR_PROVIDER } from '../services/mediaMirror.js'
import {
  createGroupBodySchema,
  groupMemberBodySchema,
  groupMemberRoleBodySchema,
  adminUpdateUserBodySchema,
  adminUpdateGroupBodySchema,
  updateServerSettingsBodySchema,
  createInviteBodySchema,
  paginationQuerySchema,
  testImmichConnectionBodySchema,
  testLocalMediaBodySchema,
  linkMediaAlbumBodySchema,
  updateMediaAlbumLinkBodySchema,
  createMediaPersonLinkBodySchema,
  adminCreateCircleBodySchema,
  adminDeleteCircleQuerySchema,
  adminUpdateCircleBodySchema,
  circleMemberBodySchema,
  adminStoriesQuerySchema,
  brandingPreviewBodySchema,
  updateBrandingBodySchema,
  updateThemesBodySchema,
  updateNavLinksBodySchema,
} from '../types.js'
import {
  BRAND_PRESETS,
  BrandingError,
  CUSTOM_PRESET,
  MAX_LOGO_BYTES,
  deleteLogo,
  derivePalette,
  getAdminBranding,
  saveBrandSettings,
  saveLogo,
  seedFor,
} from '../services/branding/index.js'
import { listPostTypeHandlers } from '../services/postTypes/registry.js'
import { buildExportArchive } from '../services/export.js'
import { createExportDownloadToken, redeemExportDownloadToken } from '../services/exportDownloadTokens.js'
import { encryptStream } from '../services/backup/encryption.js'
import { getT } from '../i18n/index.js'
import { canViewPostCircle, getUserCircleIds } from '../services/circles.js'
import { deleteStoriesWithMedia } from '../services/stories.js'
import { afterGiftListParticipantsRemoved, giftListsOfUser, redactGiftListTypeData } from '../services/giftLists.js'
import {
  getBackupOverview,
  getDiskOverview,
  getIntegrationStatus,
  getJobStatuses,
  getMigrationStatus,
  getPushHealth,
  testLocalMediaPath,
} from '../services/systemStatus.js'
import { getUpdateNotice } from '../services/updateCheck.js'
import { computeActiveAlerts, runSystemAlertsCheck } from '../services/systemAlerts.js'
import { BackupInProgressError, isBackupRunning, runBackup } from '../services/backup/index.js'
import { DIAGNOSTIC_REPORT_RETENTION_DAYS } from '../services/diagnosticReports.js'
import adminBackupRoutes from './adminBackups.js'
import adminWebhookRoutes from './adminWebhooks.js'
import adminThemeCatalogRoutes from './adminThemeCatalogs.js'
import adminMediaMirrorRoutes, { isMirroredElsewhere } from './adminMediaMirror.js'
import { getIntegrationsOverview, invalidateIntegrationChecks } from '../services/integrations.js'
import { getPublicOrigin } from '../utils/publicOrigin.js'
import { deleteUserWithPrivateConversations } from '../services/accountDeletion.js'

// Safety cap on GET /media/:provider/people's combined (own + cross-owner
// discovered) catalog size — this feeds an admin "map this person" picker,
// not a paginated browse UI, mirroring immich.ts's own MAX_PEOPLE cap on
// listPeople() itself.
const ADMIN_PEOPLE_CATALOG_CAP = 200

// Fields safe to expose to admin clients. passwordHash is selected only so
// toSafeUser() below can derive `hasPassword` from it — every caller of this
// select MUST route its result through toSafeUser(), which strips the raw
// hash before the object leaves this file.
const userSelect = {
  id: true,
  email: true,
  name: true,
  avatarUrl: true,
  isAdmin: true,
  passwordHash: true,
  emailOnNewPost: true,
  emailOnNewComment: true,
  emailOnNewLike: true,
  pushOnNewPost: true,
  pushOnNewComment: true,
  pushOnNewLike: true,
  pushOnChitchat: true,
  pushOnStory: true,
  pushOnGiftList: true,
  createdAt: true,
} as const

// Strips passwordHash from a userSelect-shaped row and replaces it with
// `hasPassword` — the admin UI uses this to badge SSO-only accounts (never
// given a local password) versus password accounts.
function toSafeUser<T extends { passwordHash: string | null }>(
  user: T
): Omit<T, 'passwordHash'> & { hasPassword: boolean } {
  const { passwordHash, ...safe } = user
  return { ...safe, hasPassword: !!passwordHash }
}

// Guards against ever leaving the app with zero admins: called before an
// update/delete that would strip isAdmin from (or delete) `userId`.
async function isLastAdmin(userId: string): Promise<boolean> {
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { isAdmin: true } })
  if (!target?.isAdmin) return false

  const adminCount = await prisma.user.count({ where: { isAdmin: true } })
  return adminCount <= 1
}

declare module 'fastify' {
  interface FastifyRequest {
    // Set by a one-time export download token minted with a passphrase.
    exportPassphrase?: string
  }
}

// The export's only protection once it leaves the server, so a minimum
// length; trimmed, as the restore forms trim what's typed.
const exportTokenBodySchema = z.object({ passphrase: z.string().trim().min(10).max(1000).optional() })

export default async function adminRoutes(fastify: FastifyInstance) {
  fastify.addHook('preHandler', async (request, reply) => {
    // GET /export is downloaded by a plain browser navigation, which can't
    // send an Authorization header: it may authenticate with a one-time
    // ?downloadToken= from POST /export/token instead.
    const downloadToken = (request.query as { downloadToken?: unknown } | undefined)?.downloadToken
    if (
      (request.routeOptions.config as { exportDownloadToken?: boolean }).exportDownloadToken &&
      !request.headers.authorization &&
      typeof downloadToken === 'string'
    ) {
      const redeemed = await redeemExportDownloadToken(downloadToken)
      if (!redeemed) return reply.status(401).send({ error: getT(request)('errors.exportDownloadTokenInvalid') })
      request.user = redeemed.user
      request.authMethod = 'session'
      request.exportPassphrase = redeemed.passphrase
      return
    }
    return fastify.authenticate(request, reply)
  })

  // Device diagnostics are operational state, not activity data. The summary
  // is computed from current rows only; the detailed list is cursor-paginated.
  fastify.get('/devices', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { cursor, take } = paginationQuerySchema.parse(request.query)
    const [devices, total, pushDenied, versions] = await Promise.all([
      prisma.device.findMany({
        orderBy: { id: 'asc' },
        ...paginationArgs({ cursor, take }),
        select: {
          id: true,
          installId: true,
          platform: true,
          osVersion: true,
          appVersion: true,
          appBuild: true,
          pushPermission: true,
          user: { select: { id: true, name: true, email: true, avatarUrl: true } },
        },
      }),
      prisma.device.count(),
      prisma.device.count({ where: { pushPermission: 'denied' } }),
      prisma.device.groupBy({
        by: ['appVersion', 'platform'],
        _count: { _all: true },
      }),
    ])
    const { items, nextCursor } = paginate(devices, take)

    return {
      summary: {
        total,
        pushDenied,
        versions: versions
          .map(({ appVersion, platform, _count }) => ({ appVersion, platform, count: _count._all }))
          .sort((a, b) => a.appVersion.localeCompare(b.appVersion) || a.platform.localeCompare(b.platform)),
      },
      items,
      nextCursor,
    }
  })

  fastify.delete('/devices/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    const result = await prisma.device.deleteMany({ where: { id } })
    if (result.count === 0) return reply.status(404).send({ error: getT(request)('errors.deviceNotFound') })
    return { success: true }
  })

  // Diagnostic reports members sent from the app (issue #357). Read-only for
  // the admin apart from deleting; passing one on is up to them (copy the
  // text into an issue), the server never sends it anywhere. Newest first.
  fastify.get('/diagnostics', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { cursor, take } = paginationQuerySchema.parse(request.query)
    const reports = await prisma.diagnosticReport.findMany({
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...paginationArgs({ cursor, take }),
      select: {
        id: true,
        kind: true,
        platform: true,
        appVersion: true,
        text: true,
        data: true,
        createdAt: true,
        user: { select: { id: true, name: true, email: true, avatarUrl: true } },
      },
    })
    const { items, nextCursor } = paginate(reports, take)
    return { items, nextCursor, retentionDays: DIAGNOSTIC_REPORT_RETENTION_DAYS }
  })

  fastify.delete('/diagnostics/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    const result = await prisma.diagnosticReport.deleteMany({ where: { id } })
    if (result.count === 0) return reply.status(404).send({ error: getT(request)('errors.diagnosticReportNotFound') })
    return { success: true }
  })

  // Dashboard overview: totals, a 14-day activity trend, and recent activity.
  fastify.get('/stats', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    // Bucketed and queried entirely in UTC (matching how `createdAt` is stored
    // and read back) so the range lines up with the day keys below regardless
    // of the server's local timezone.
    const now = new Date()
    const rangeStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 13))

    // Recent activity is a content-reading surface, so like /content/posts it
    // excludes circles the calling admin isn't a member of. The totals and
    // the trend below stay global — aggregate counts reveal no per-post info.
    const adminCircleIds = await getUserCircleIds(request.user!.id)

    const [
      userCount,
      adminCount,
      groupCount,
      postCount,
      commentCount,
      likeCount,
      postsByDayRows,
      recentPosts,
      topGroups,
    ] = await Promise.all([
      prisma.user.count(),
      prisma.user.count({ where: { isAdmin: true } }),
      prisma.group.count(),
      prisma.post.count(),
      prisma.comment.count(),
      prisma.like.count(),
      // One grouped count in SQL instead of fetching every post row in the
      // range and bucketing in JS. `AT TIME ZONE 'UTC'` keeps the day keys
      // aligned with the UTC skeleton below regardless of the DB session's
      // timezone.
      prisma.$queryRaw<{ day: string; count: number }[]>`
        SELECT to_char(date_trunc('day', "createdAt" AT TIME ZONE 'UTC'), 'YYYY-MM-DD') AS day,
               COUNT(*)::int AS count
        FROM "Post"
        WHERE "createdAt" >= ${rangeStart}
        GROUP BY 1
      `,
      prisma.post.findMany({
        take: 5,
        orderBy: { createdAt: 'desc' },
        where: { OR: [{ circleId: null }, { circleId: { in: adminCircleIds } }] },
        select: {
          id: true,
          type: true,
          createdAt: true,
          author: { select: { name: true, avatarUrl: true } },
          group: { select: { name: true } },
          _count: { select: { comments: true, likes: true } },
        },
      }),
      prisma.group.findMany({
        take: 5,
        orderBy: { posts: { _count: 'desc' } },
        select: { id: true, name: true, _count: { select: { posts: true } } },
      }),
    ])

    const postsByDay = Array.from({ length: 14 }, (_, i) => {
      const d = new Date(rangeStart)
      d.setUTCDate(d.getUTCDate() + i)
      return { date: d.toISOString().slice(0, 10), count: 0 }
    })
    const dayIndex = new Map(postsByDay.map((d, i) => [d.date, i]))
    for (const row of postsByDayRows) {
      const idx = dayIndex.get(row.day)
      if (idx !== undefined) postsByDay[idx].count = row.count
    }

    return {
      counts: {
        users: userCount,
        admins: adminCount,
        groups: groupCount,
        posts: postCount,
        comments: commentCount,
        likes: likeCount,
      },
      postsByDay,
      recentPosts: recentPosts.map(({ author, group, _count, ...post }) => ({
        ...post,
        authorName: author.name,
        authorAvatarUrl: author.avatarUrl,
        groupName: group.name,
        commentCount: _count.comments,
        likeCount: _count.likes,
      })),
      topGroups: topGroups.map(({ _count, ...group }) => ({
        ...group,
        postCount: _count.posts,
      })),
    }
  })

  // Users
  fastify.get('/users', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { cursor, take } = paginationQuerySchema.parse(request.query)
    const { groupId, q, isAdmin } = request.query as { groupId?: string; q?: string; isAdmin?: string }

    const users = await prisma.user.findMany({
      where: {
        ...(groupId ? { groupMemberships: { some: { groupId } } } : {}),
        ...(isAdmin === 'true' ? { isAdmin: true } : {}),
        ...(q
          ? {
              OR: [{ name: { contains: q, mode: 'insensitive' } }, { email: { contains: q, mode: 'insensitive' } }],
            }
          : {}),
      },
      orderBy: { id: 'asc' },
      ...paginationArgs({ cursor, take }),
      select: {
        ...userSelect,
        groupMemberships: {
          select: { group: { select: { id: true, name: true } } },
          orderBy: { group: { name: 'asc' } },
        },
        twoFactor: { select: { enabledAt: true } },
        _count: { select: { passkeys: true } },
      },
    })

    const { items, nextCursor } = paginate(users, take)

    // Flatten memberships into a plain `groups` array for the admin UI.
    return {
      items: items.map(({ groupMemberships, twoFactor, _count, ...user }) => ({
        ...toSafeUser(user),
        // Whether the member protects their password sign-in with a second
        // step, so an admin can see who to help after a lost phone.
        twoFactorEnabled: !!twoFactor?.enabledAt,
        passkeyCount: _count.passkeys,
        groups: groupMemberships.map((m) => m.group),
      })),
      nextCursor,
    }
  })

  fastify.patch('/users/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { id } = request.params as { id: string }
    const body = adminUpdateUserBodySchema.parse(request.body)

    if (body.isAdmin === false && (await isLastAdmin(id))) {
      return reply.status(400).send({ error: t('errors.cannotRemoveLastAdmin') })
    }

    try {
      const user = await prisma.user.update({
        where: { id },
        data: body,
        select: userSelect,
      })
      return toSafeUser(user)
    } catch (err) {
      if (isRecordNotFound(err)) return reply.status(404).send({ error: t('errors.userNotFound') })
      throw err
    }
  })

  // Permanently removes the account — cascades to delete all of their posts,
  // comments, likes, favorites, and notifications too (see onDelete: Cascade
  // on Post.author/Comment.author etc. in schema.prisma). Also invalidates
  // the session cache so any token already in flight for this user id stops
  // being treated as current right away rather than waiting out its TTL.
  fastify.delete('/users/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { id } = request.params as { id: string }

    if (id === request.user!.id) {
      return reply.status(400).send({ error: t('errors.cannotDeleteYourself') })
    }
    if (await isLastAdmin(id)) {
      return reply.status(400).send({ error: t('errors.cannotRemoveLastAdmin') })
    }

    try {
      // Stories cascade with the user; delete them first so their photos
      // leave the disk too.
      await deleteStoriesWithMedia({ authorId: id })
      const giftLists = await giftListsOfUser(id)
      await deleteUserWithPrivateConversations(id)
      invalidateSessionCache(id)
      await afterGiftListParticipantsRemoved(giftLists, request.user!.id)
      return { success: true }
    } catch (err) {
      if (isRecordNotFound(err)) return reply.status(404).send({ error: t('errors.userNotFound') })
      throw err
    }
  })

  // Turns a member's two-step verification off, for someone who lost their
  // phone and their recovery codes. They sign in with their password alone
  // again and can set it up anew. Signed-in admin only: an admin API token
  // must not be able to strip the second step from an account.
  fastify.delete('/users/:id/two-factor', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = request.params as { id: string }
    if (!(await prisma.user.findUnique({ where: { id }, select: { id: true } }))) {
      return reply.status(404).send({ error: getT(request)('errors.userNotFound') })
    }
    await removeTwoFactor(id)
    return { success: true }
  })

  // Removes every passkey of a member (a lost or stolen device). They sign
  // in with their password again and can add new ones. Signed-in admin only.
  fastify.delete('/users/:id/passkeys', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = request.params as { id: string }
    if (!(await prisma.user.findUnique({ where: { id }, select: { id: true } }))) {
      return reply.status(404).send({ error: getT(request)('errors.userNotFound') })
    }
    return { success: true, removed: await deleteAllPasskeys(id) }
  })

  // The registered post types, for the admin UI's "allowed post types"
  // checkboxes in the group form — the registry is compile-time
  // (services/postTypes/registry.ts), so this list is static per server
  // version.
  fastify.get('/post-types', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    return { items: listPostTypeHandlers().map((handler) => ({ id: handler.id })) }
  })

  // Groups
  //
  // Admin group responses carry the RAW stored allowedPostTypes (an empty
  // array means "all allowed"), unlike the member-facing routes/groups.ts,
  // which resolve it — the admin UI needs to distinguish "all" from an
  // explicit list to render its checkboxes.
  fastify.get('/groups', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const groups = await prisma.group.findMany({
      orderBy: { name: 'asc' },
      include: { _count: { select: { members: true } } },
    })

    return groups.map(({ _count, ...group }) => ({
      ...group,
      memberCount: _count.members,
    }))
  })

  fastify.post('/groups', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const body = createGroupBodySchema.parse(request.body)
    assertKnownPostTypes(body.allowedPostTypes)

    const group = await prisma.$transaction(async (tx) => {
      const created = await tx.group.create({
        data: {
          name: body.name,
          description: body.description,
          allowedPostTypes: body.allowedPostTypes ?? [],
          chitchatEnabled: body.chitchatEnabled ?? false,
          storiesEnabled: body.storiesEnabled ?? true,
        },
      })
      await tx.chatConversation.create({ data: { kind: 'FAMILY', groupId: created.id } })
      return created
    })

    return group
  })

  fastify.patch('/groups/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    const body = adminUpdateGroupBodySchema.parse(request.body)
    return updateGroup(id, body)
  })

  fastify.delete('/groups/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }

    try {
      await prisma.group.delete({ where: { id } })
      return { success: true }
    } catch (err) {
      if (isRecordNotFound(err)) return reply.status(404).send({ error: getT(request)('errors.groupNotFound') })
      throw err
    }
  })

  fastify.get('/groups/:id/members', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }

    const members = await prisma.groupMember.findMany({
      where: { groupId: id },
      include: {
        user: {
          select: userSelect,
        },
      },
      orderBy: { joinedAt: 'asc' },
    })

    return members.map((m) => ({ ...toSafeUser(m.user), joinedAt: m.joinedAt, role: m.role }))
  })

  fastify.post('/groups/:id/members', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    const body = groupMemberBodySchema.parse(request.body)

    try {
      await prisma.groupMember.create({
        data: {
          groupId: id,
          userId: body.userId,
        },
      })
    } catch (err) {
      // Unique constraint: the user is already a member of this group.
      if (isUniqueConstraintViolation(err)) {
        return reply.status(409).send({ error: getT(request)('errors.userAlreadyMember') })
      }
      throw err
    }

    emitDomainEvent('member.joined', { groupId: id, userId: body.userId })

    return { success: true }
  })

  fastify.delete('/groups/:id/members/:userId', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id, userId } = request.params as { id: string; userId: string }

    return removeGroupMember(id, userId, request.user!.id)
  })

  fastify.put('/groups/:id/members/:userId/role', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id, userId } = request.params as { id: string; userId: string }
    return setMemberRole(id, userId, groupMemberRoleBodySchema.parse(request.body).role)
  })

  // Invites: single-use links that let someone join a group without an
  // existing account or an allowedEmails entry.
  fastify.get('/groups/:id/invites', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    return listInvites(id, getPublicOrigin(request))
  })

  fastify.post('/groups/:id/invites', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    const body = createInviteBodySchema.parse(request.body)
    return createInvite(id, body, request.user!, getPublicOrigin(request))
  })

  fastify.delete('/invites/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    return revokeInvite(id)
  })

  // Content moderation: cross-group visibility into posts/comments so an
  // admin can review them without being a member of every group. Deleting
  // reuses DELETE /api/posts/:id and /api/comments/:id (already allow an
  // admin to remove any post/comment) — that removal is permanent. A
  // cross-posted post's admin delete stays single-row even though an
  // author's own delete fans out to every sibling — moderation is
  // deliberately per-group (see the isAdmin branch in posts.ts's DELETE).
  // --- Family Circles -------------------------------------------------------
  // Management is admin-only, the same posture group management already has
  // (see the "group mutations live only in admin.ts" convention). There is no
  // per-circle admin role in this version.
  //
  // Unlike the member-facing routes in routes/circles.ts, these enumerate
  // EVERY circle in a group regardless of the calling admin's own membership:
  // an admin has to be able to manage a circle they aren't in. Note that this
  // is management access only — it does not extend to reading the circle's
  // content (see the content moderation routes above).

  fastify.get('/groups/:id/circles', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    return listCircles(id)
  })

  fastify.post('/groups/:id/circles', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    return createCircle(id, adminCreateCircleBodySchema.parse(request.body), request.user!.id)
  })

  fastify.patch('/circles/:circleId', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { circleId } = request.params as { circleId: string }
    return updateCircle(circleId, adminUpdateCircleBodySchema.parse(request.body), request.user!.id)
  })

  // Deleting a circle permanently deletes its posts; see deleteCircle().
  fastify.delete('/circles/:circleId', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { circleId } = request.params as { circleId: string }
    const { deleteContent } = adminDeleteCircleQuerySchema.parse(request.query)
    return deleteCircle(circleId, deleteContent)
  })

  fastify.post('/circles/:circleId/members', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { circleId } = request.params as { circleId: string }
    return addCircleMember(circleId, circleMemberBodySchema.parse(request.body).userId)
  })

  fastify.delete('/circles/:circleId/members/:userId', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { circleId, userId } = request.params as { circleId: string; userId: string }
    return removeCircleMember(circleId, userId)
  })

  fastify.get('/content/posts', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { groupId, authorId, q } = request.query as {
      groupId?: string
      authorId?: string
      q?: string
    }
    const { cursor, take } = paginationQuerySchema.parse(request.query)

    // Circle privacy applies to admins too: an admin sees a circle-scoped
    // post here only if they are themselves a member of that circle. This is
    // a deliberate, documented trade-off — it means content inside a circle
    // an admin isn't in cannot be moderated from this screen, and the only
    // admin action reaching it is deleting the whole circle (which reports
    // its post count first). GET /api/admin/export is the one exception: it
    // is a full backup, not a reading surface. See docs/docs/security.md.
    const adminCircleIds = await getUserCircleIds(request.user!.id)

    const posts = await prisma.post.findMany({
      where: {
        ...(groupId ? { groupId } : {}),
        ...(authorId ? { authorId } : {}),
        ...(q ? { content: { contains: q, mode: 'insensitive' } } : {}),
        OR: [{ circleId: null }, { circleId: { in: adminCircleIds } }],
      },
      orderBy: { createdAt: 'desc' },
      ...paginationArgs({ cursor, take }),
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        group: { select: { id: true, name: true } },
        _count: { select: { comments: true, likes: true } },
      },
    })

    const { items, nextCursor } = paginate(posts, take)

    return {
      items: items.map(({ _count, ...post }) => ({
        // A participating admin who didn't start a gift list mustn't see its
        // exclusions here either (services/giftLists.ts).
        ...redactGiftListTypeData(post, request.user!.id),
        commentCount: _count.comments,
        likeCount: _count.likes,
      })),
      nextCursor,
    }
  })

  fastify.get('/content/comments', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { groupId, authorId, q } = request.query as {
      groupId?: string
      authorId?: string
      q?: string
    }
    const { cursor, take } = paginationQuerySchema.parse(request.query)

    // Circle privacy applies to admins too: an admin sees a circle-scoped
    // post here only if they are themselves a member of that circle. This is
    // a deliberate, documented trade-off — it means content inside a circle
    // an admin isn't in cannot be moderated from this screen, and the only
    // admin action reaching it is deleting the whole circle (which reports
    // its post count first). GET /api/admin/export is the one exception: it
    // is a full backup, not a reading surface. See docs/docs/security.md.
    const adminCircleIds = await getUserCircleIds(request.user!.id)

    const comments = await prisma.comment.findMany({
      where: {
        ...(authorId ? { authorId } : {}),
        ...(q ? { content: { contains: q, mode: 'insensitive' } } : {}),
        // A comment inherits its post's audience.
        post: {
          ...(groupId ? { groupId } : {}),
          OR: [{ circleId: null }, { circleId: { in: adminCircleIds } }],
        },
      },
      orderBy: { createdAt: 'desc' },
      ...paginationArgs({ cursor, take }),
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        post: { select: { id: true, content: true, group: { select: { id: true, name: true } } } },
      },
    })

    return paginate(comments, take)
  })

  // Stories moderation: live stories and pinned Highlights (an expired,
  // unpinned story is already gone for members and about to be deleted by
  // the expiry job). Same circle rule as /content/posts — an admin sees a
  // circle story only if they're in that circle. Private replies are never
  // exposed here or anywhere else to admins.
  fastify.get('/content/stories', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { groupId, authorId, cursor, take } = adminStoriesQuerySchema.parse(request.query)
    const adminCircleIds = await getUserCircleIds(request.user!.id)

    const stories = await prisma.story.findMany({
      where: {
        ...(groupId ? { groupId } : {}),
        ...(authorId ? { authorId } : {}),
        AND: [
          { OR: [{ circleId: null }, { circleId: { in: adminCircleIds } }] },
          { OR: [{ expiresAt: { gt: new Date() } }, { pinnedAt: { not: null } }] },
        ],
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...paginationArgs({ cursor, take }),
      include: {
        author: { select: { id: true, name: true, avatarUrl: true } },
        group: { select: { id: true, name: true } },
        _count: { select: { views: true, reactions: true } },
      },
    })

    const { items, nextCursor } = paginate(stories, take)
    return {
      items: items.map(({ _count, crossStoryId: _crossStoryId, ...story }) => ({
        ...story,
        viewCount: _count.views,
        reactionCount: _count.reactions,
      })),
      nextCursor,
    }
  })

  // Per-group, like admin post moderation: deleting one cross-post sibling
  // leaves the others (and therefore their shared photo) in place.
  fastify.delete('/content/stories/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    const story = await prisma.story.findUnique({ where: { id }, select: { circleId: true } })
    if (!story || !(await canViewPostCircle(story.circleId, request.user!.id))) {
      return reply.status(404).send({ error: getT(request)('errors.storyNotFound') })
    }

    await deleteStoriesWithMedia({ id })
    return { success: true }
  })

  // Lets an admin manually resend a post's push notification (e.g. a member
  // missed it because their device was offline when it first fired) — see
  // resendPostPush() in services/notifications.ts. Push-only: doesn't touch
  // email or re-create the in-app Notification row.
  fastify.post('/content/posts/:id/retrigger-push', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const t = getT(request)
    const { id } = request.params as { id: string }

    // An admin outside the post's circle can't see it on the Content page, so
    // they mustn't be able to act on it here either — 404, the same answer
    // that page's absence implies. resendPostPush() also filters recipients,
    // so this is defence in depth rather than the only check.
    const post = await prisma.post.findUnique({ where: { id }, select: { circleId: true } })
    if (post && !(await canViewPostCircle(post.circleId, request.user!.id))) {
      reply.status(404).send({ error: t('errors.postNotFound') })
      return
    }

    try {
      const result = await resendPostPush(id, request.user!.id)
      if (!result) {
        reply.status(404).send({ error: t('errors.postNotFound') })
        return
      }
      reply.send(result)
    } catch (err) {
      if (err instanceof PushNotificationError) {
        reply.status(400).send({ error: t(`errors.${err.code}`) })
        return
      }
      throw err
    }
  })

  // Delivery log for push-notification send attempts — organic (post
  // created, comment created, ...) and admin-triggered ("resend push")
  // alike. One row per Expo API call, written by sendPush() in
  // services/notificationChannels/push.ts.
  fastify.get('/push-log', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { postId } = request.query as { postId?: string }
    const { cursor, take } = paginationQuerySchema.parse(request.query)

    // A log row joins its post's `content`, which makes this a third content
    // READING surface alongside /content/posts and /content/comments — so it
    // takes the same circle narrowing they do. DM delivery rows are excluded
    // entirely; other rows with no post (family chat or on-this-day) carry no
    // private conversation content.
    const adminCircleIds = await getUserCircleIds(request.user!.id)

    const logs = await prisma.pushDeliveryLog.findMany({
      where: {
        ...(postId ? { postId } : {}),
        notifyType: { not: 'new_direct_message' },
        OR: [{ postId: null }, { post: { OR: [{ circleId: null }, { circleId: { in: adminCircleIds } }] } }],
      },
      orderBy: { createdAt: 'desc' },
      ...paginationArgs({ cursor, take }),
      include: {
        post: { select: { id: true, content: true, group: { select: { id: true, name: true } } } },
        triggeredByAdmin: { select: { id: true, name: true, avatarUrl: true } },
      },
    })

    return paginate(logs, take)
  })

  // Server settings (stored in DB, editable by admin)
  fastify.get('/settings', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    return redactSettings(await getAllSettings())
  })

  fastify.patch('/settings', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const body = updateServerSettingsBodySchema.parse(request.body)
    const current = await getAllSettings()
    // Passkeys are bound to one HTTPS address, the `publicUrl` setting. They
    // can't be on without it, and it can't be taken away while they are on:
    // the admin switches passkeys off first, knowingly.
    const next = { ...current, ...body }
    const nextOrigin = passkeyOrigin(String(next.publicUrl ?? ''))
    // Moving to another hostname while they stay on would quietly break
    // every existing passkey, so that also takes switching them off first.
    const moved = current.passkeysEnabled && nextOrigin?.rpId !== passkeyOrigin(current.publicUrl)?.rpId
    if (next.passkeysEnabled && (!nextOrigin || moved)) {
      return reply
        .status(400)
        .send({ error: getT(request)('errors.passkeysNeedPublicUrl'), code: 'passkeysNeedPublicUrl' })
    }
    const updated = await updateSettings(applySecretWriteRules(body, current))
    // The Integrations overview's cached connection checks describe the old
    // settings.
    invalidateIntegrationChecks()
    return redactSettings(updated)
  })

  // System status panel (issue #228): backups + disk, jobs + migrations,
  // push health and the active alerts. Integrations are a separate request
  // because they probe external services and can take seconds.
  fastify.get('/status', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const now = new Date()
    const [backups, disk, jobs, migrations, push, alerts, update] = await Promise.all([
      getBackupOverview(now),
      getDiskOverview(),
      getJobStatuses(),
      getMigrationStatus(),
      getPushHealth(now),
      computeActiveAlerts(now),
      getUpdateNotice(),
    ])
    return { backups, disk, jobs, migrations, push, alerts, update }
  })

  fastify.get('/storage', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    return storageStatus()
  })
  for (const action of ['migration', 'cleanup'] as const) {
    fastify.post(`/storage/${action}`, async (request, reply) => {
      if (requireAdmin(request, reply)) return
      const source =
        action === 'cleanup'
          ? z.object({ confirmSource: z.string().min(1) }).parse(request.body).confirmSource
          : undefined
      try {
        await startStorageMigration(source)
      } catch (err) {
        if (err instanceof StorageMigrationError) return reply.status(409).send({ error: err.message })
        throw err
      }
      return reply.status(202).send({ started: true })
    })
  }

  // The admin Integrations overview (services/integrations.ts). `?check=1`
  // runs the connection checks now instead of serving the cached result.
  fastify.get('/integrations', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const { check } = request.query as { check?: string }
    return getIntegrationsOverview({ check: check === '1' || check === 'true' })
  })

  fastify.get('/status/integrations', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    return getIntegrationStatus()
  })

  // Just the alert conditions (plus the update notice), for the banner every
  // admin page shows.
  fastify.get('/status/alerts', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const [alerts, update] = await Promise.all([computeActiveAlerts(), getUpdateNotice()])
    return { alerts, update }
  })

  // "Run backup now". A full run can take minutes (the first uploads mirror
  // copies the whole library), so it runs in the background: 202 right away,
  // and the status panel polls GET /status for the outcome.
  fastify.post('/backups/run', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    if (isBackupRunning()) {
      return reply.status(409).send({ error: getT(request)('errors.backupInProgress') })
    }
    runBackup('manual')
      .catch((err) => {
        if (!(err instanceof BackupInProgressError)) request.log.error(err, 'manual backup failed')
      })
      .then(() => runSystemAlertsCheck())
      .catch((err) => request.log.error(err, 'system alerts check failed'))
    return reply.status(202).send({ started: true })
  })

  // List/download/delete/restore backups (the admin Backups page).
  await fastify.register(adminBackupRoutes)
  await fastify.register(adminMediaMirrorRoutes)
  // Outbound webhooks per family (issue #500).
  await fastify.register(adminWebhookRoutes)
  // Community theme catalogs on GitHub (issue #542).
  await fastify.register(adminThemeCatalogRoutes)

  // Opt-in member themes (issue #542, services/themes.ts): which themes
  // members may pick and the server default. famlin is always offered.
  fastify.get('/themes', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const registry = await getRegistry()
    return adminThemes(await getThemeConfig(registry), registry)
  })

  fastify.put('/themes', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const body = updateThemesBodySchema.parse(request.body)
    const registry = await getRegistry()
    const unknown = [...body.offered, body.default].find((id) => !isKnownTheme(id, registry))
    if (unknown) {
      return reply.status(400).send({ error: getT(request)('errors.unknownTheme'), code: 'unknownTheme' })
    }
    const offered = [...new Set([DEFAULT_THEME_ID, ...body.offered])]
    if (!offered.includes(body.default)) {
      return reply.status(400).send({ error: getT(request)('errors.themeNotOffered'), code: 'themeNotOffered' })
    }
    // Stored explicitly, so a theme added in a later release isn't offered
    // until the admin ticks it. User rows are left alone: a member whose
    // theme is no longer offered falls back on their next load.
    await updateSettings({ themesOffered: offered, themeDefault: body.default })
    return adminThemes(await getThemeConfig(registry), registry)
  })

  // Custom navigation links (issue #582, services/navLinks.ts). The whole
  // list is replaced at once, in display order.
  fastify.get('/nav-links', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    return { links: (await getAllSettings()).navLinks }
  })

  fastify.put('/nav-links', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const body = updateNavLinksBodySchema.parse(request.body)
    // An unknown id is refused, never dropped: dropping the last one would
    // turn a restricted link into one every member sees.
    const requested = [...new Set(body.links.flatMap((link) => link.groupIds))]
    const found = await prisma.group.count({ where: { id: { in: requested } } })
    if (found !== requested.length) {
      return reply.status(400).send({ error: getT(request)('errors.unknownGroup'), code: 'unknownGroup' })
    }
    const links = withIds(body.links)
    const updated = await updateSettings({ navLinks: links })
    return { links: updated.navLinks }
  })

  // Per-family branding (issue #164, services/branding/). One brand per
  // server; the palette is derived server-side so mobile and web can't drift.
  fastify.get('/branding', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    return getAdminBranding()
  })

  fastify.put('/branding', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const body = updateBrandingBodySchema.parse(request.body)
    if (body.preset !== CUSTOM_PRESET && !(body.preset in BRAND_PRESETS)) {
      return reply.status(400).send({ error: getT(request)('errors.unknownBrandPreset') })
    }
    return saveBrandSettings({
      preset: body.preset,
      color: body.preset === CUSTOM_PRESET ? body.color : null,
      name: body.name,
    })
  })

  // Live preview for the settings page: what a preset/custom color would
  // derive to (contrast adjustment + semantic shifts), without saving.
  fastify.post('/branding/preview', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const body = brandingPreviewBodySchema.parse(request.body)
    if (body.preset !== CUSTOM_PRESET && !(body.preset in BRAND_PRESETS)) {
      return reply.status(400).send({ error: getT(request)('errors.unknownBrandPreset') })
    }
    return derivePalette(seedFor(body.preset, body.color ?? null))
  })

  fastify.post('/branding/logo', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    const t = getT(request)
    if (!request.isMultipart()) {
      return reply.status(400).send({ error: t('errors.invalidLogo') })
    }

    let buffer: Buffer
    try {
      const file = await request.file({ limits: { fileSize: MAX_LOGO_BYTES, files: 1 } })
      if (!file) return reply.status(400).send({ error: t('errors.invalidLogo') })
      buffer = await file.toBuffer()
    } catch (err) {
      if ((err as { code?: string } | null)?.code === 'FST_REQ_FILE_TOO_LARGE') {
        return reply.status(400).send({ error: t('errors.logoTooLarge') })
      }
      throw err
    }

    try {
      return await saveLogo(buffer)
    } catch (err) {
      if (err instanceof BrandingError) return reply.status(400).send({ error: t(err.key) })
      throw err
    }
  })

  fastify.delete('/branding/logo', async (request, reply) => {
    if (requireAdmin(request, reply)) return
    return deleteLogo()
  })

  // Media integrations: each provider is one server-level connection
  // (configured above via /settings) shared by every group; below, an admin
  // links specific provider albums to specific Famlin groups so members can
  // pick photos from them (see services/media/registry.ts for the providers).
  fastify.post('/immich/test', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const body = testImmichConnectionBodySchema.parse(request.body)
    // The saved key is only ever sent to the saved server: testing another
    // address needs the key typed in, or this route would hand the stored key
    // to any URL the caller names.
    const saved = await getImmichSettings()
    const sameServer = body.serverUrl.trim().replace(/\/+$/, '') === saved.serverUrl
    const apiKey = body.apiKey || (sameServer ? saved.apiKey : '')
    if (!apiKey) return { ok: false, error: 'unauthorized' }
    return testImmichConnection(body.serverUrl, apiKey)
  })

  // Validates a local-media root path before the admin saves it — the
  // equivalent of /immich/test for the local-folder provider. Path probing is
  // admin-only by definition of this route, and the saved value is what the
  // provider later trusts.
  fastify.post('/media/local/test', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const body = testLocalMediaBodySchema.parse(request.body)
    return testLocalMediaPath(body.rootPath)
  })

  // The admin "link an album" picker's catalog, per provider.
  fastify.get('/media/:provider/albums', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { provider: providerId } = request.params as { provider: string }
    const provider = getMediaProvider(providerId)
    if (!provider) return reply.status(404).send({ error: t('errors.mediaAlbumLinkNotFound') })

    try {
      return await provider.listAlbums()
    } catch (err) {
      if (err instanceof MediaProviderError) {
        return reply.status(mediaErrorStatus(err)).send({ error: t(mediaErrorKey(err)), code: err.code })
      }
      throw err
    }
  })

  fastify.get('/groups/:id/media-albums', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const { id } = request.params as { id: string }
    return prisma.mediaAlbumLink.findMany({
      where: { groupId: id },
      orderBy: { createdAt: 'desc' },
    })
  })

  fastify.post('/groups/:id/media-albums', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { id } = request.params as { id: string }
    const body = linkMediaAlbumBodySchema.parse(request.body)

    // Syntactic validity per provider (Immich uuid / safe folder name) — a
    // crafted album id must never reach the provider's filesystem/API.
    const provider = getMediaProvider(body.provider)!
    if (!provider.isValidAlbumId(body.externalAlbumId)) {
      return reply.status(400).send({ error: t('errors.validationFailed') })
    }
    // Another family's upload mirror album: linking it here would show that
    // family's photos to this one (issue #420).
    if (body.provider === 'immich' && (await isMirroredElsewhere(id, body.externalAlbumId))) {
      return reply.status(409).send({ error: t('errors.mediaAlbumMirroredElsewhere') })
    }

    try {
      const link = await prisma.mediaAlbumLink.create({
        data: {
          groupId: id,
          provider: body.provider,
          externalAlbumId: body.externalAlbumId,
          albumName: body.albumName,
        },
      })
      return link
    } catch (err) {
      // Unique constraint: this album is already linked to this group.
      if (isUniqueConstraintViolation(err)) {
        return reply.status(409).send({ error: t('errors.mediaAlbumAlreadyLinked') })
      }
      throw err
    }
  })

  fastify.delete('/media-albums/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { id } = request.params as { id: string }
    try {
      await prisma.mediaAlbumLink.delete({ where: { id } })
      return { success: true }
    } catch (err) {
      if (isRecordNotFound(err)) return reply.status(404).send({ error: t('errors.mediaAlbumLinkNotFound') })
      throw err
    }
  })

  // Toggles whether/how src/jobs/newAssets.ts surfaces newly-added assets on
  // this linked album — OFF (default), MANUAL (a notification), or AUTO (a
  // real Post). The job itself resolves this per link on every run.
  fastify.patch('/media-albums/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { id } = request.params as { id: string }
    const body = updateMediaAlbumLinkBodySchema.parse(request.body)

    try {
      return await prisma.mediaAlbumLink.update({
        where: { id },
        data: { newAssetMode: body.newAssetMode },
      })
    } catch (err) {
      if (isRecordNotFound(err)) return reply.status(404).send({ error: t('errors.mediaAlbumLinkNotFound') })
      throw err
    }
  })

  // The admin "map a person" picker's catalog for one provider — only
  // providers that implement the optional listPeople() capability (Immich
  // today) support this. listPeople() alone only sees people the API key's
  // own account recognizes; on top of that, this also surfaces cross-owner
  // people (recognized in *other* Immich users' shared-album photos) via
  // getAlbumAssetPeople across every album linked to this provider, so an
  // admin can map someone who never appears in the key owner's own /people
  // list. Same response shape either way — the admin UI needs no changes.
  fastify.get('/media/:provider/people', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { provider: providerId } = request.params as { provider: string }
    const provider = getMediaProvider(providerId)
    if (!provider) return reply.status(404).send({ error: t('errors.mediaAlbumLinkNotFound') })
    if (!provider.listPeople) {
      return reply.status(400).send({ error: t('errors.mediaProviderLacksPeople') })
    }

    try {
      const ownPeople = await provider.listPeople()
      const byId = new Map(ownPeople.map((p) => [p.id, p]))

      if (provider.getAlbumAssetPeople) {
        const links = await prisma.mediaAlbumLink.findMany({
          where: { provider: providerId },
          select: { externalAlbumId: true },
        })
        const albumIds = [...new Set(links.map((l) => l.externalAlbumId))]

        for (const albumId of albumIds) {
          if (byId.size >= ADMIN_PEOPLE_CATALOG_CAP) break
          try {
            const albumPeople = await provider.getAlbumAssetPeople(albumId)
            for (const people of albumPeople.values()) {
              for (const person of people) {
                if (byId.has(person.id) || byId.size >= ADMIN_PEOPLE_CATALOG_CAP) continue
                const thumbnailDataUri = provider.getPersonThumbnail
                  ? await provider.getPersonThumbnail(person.id).catch(() => null)
                  : null
                byId.set(person.id, { id: person.id, name: person.name, thumbnailDataUri })
              }
            }
          } catch (err) {
            // One failing album's cross-owner discovery shouldn't blank out
            // the key owner's own people (already resolved above) — log and
            // move on to the next linked album.
            console.warn(`admin media people: failed to discover album people for ${providerId}/${albumId}:`, err)
          }
        }
      }

      // People Immich recognized in the families' upload-mirror albums
      // (mirrorPeople.ts) — read with the mirror key, so they show up even
      // when the mirror account isn't the read key's account.
      if (providerId === MIRROR_PROVIDER) {
        const remaining = ADMIN_PEOPLE_CATALOG_CAP - byId.size
        for (const person of await mirrorAlbumPeopleCatalog(new Set(byId.keys()), remaining)) {
          byId.set(person.id, person)
        }
      }

      return [...byId.values()]
    } catch (err) {
      if (err instanceof MediaProviderError) {
        return reply.status(mediaErrorStatus(err)).send({ error: t(mediaErrorKey(err)), code: err.code })
      }
      throw err
    }
  })

  // Every provider-person -> Famlin-user mapping, across every provider —
  // the admin UI's single management table.
  fastify.get('/media/people-links', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    return prisma.mediaPersonLink.findMany({
      orderBy: { createdAt: 'desc' },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    })
  })

  // Upserts on the (provider, externalPersonId) unique pair — re-mapping an
  // already-linked person (a different label/user) is a normal edit, not an
  // error.
  fastify.post('/media/people-links', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const body = createMediaPersonLinkBodySchema.parse(request.body)

    if (body.userId) {
      const user = await prisma.user.findUnique({ where: { id: body.userId }, select: { id: true } })
      if (!user) return reply.status(400).send({ error: t('errors.userNotFound') })
    }

    return prisma.mediaPersonLink.upsert({
      where: { provider_externalPersonId: { provider: body.provider, externalPersonId: body.externalPersonId } },
      create: {
        provider: body.provider,
        externalPersonId: body.externalPersonId,
        label: body.label,
        userId: body.userId,
      },
      update: {
        label: body.label,
        userId: body.userId ?? null,
      },
      include: { user: { select: { id: true, name: true, email: true, avatarUrl: true } } },
    })
  })

  fastify.delete('/media/people-links/:id', async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const t = getT(request)
    const { id } = request.params as { id: string }
    try {
      await prisma.mediaPersonLink.delete({ where: { id } })
      return { success: true }
    } catch (err) {
      if (isRecordNotFound(err)) return reply.status(404).send({ error: t('errors.mediaPersonLinkNotFound') })
      throw err
    }
  })

  // Full data export: a zip of all family content (users sans credentials,
  // groups/members, posts, comments, reactions, favorites, chat messages) and
  // the entire uploads directory — see services/export.ts for exactly what's
  // deliberately left out (Setting, invites, tokens, notification history).
  // Mints the one-time ?downloadToken= the admin UI puts in the export's
  // download URL — see services/exportDownloadTokens.ts. Login sessions
  // only, like minting an API token: a PAT can call GET /export directly.
  // Optional `passphrase` (issue #495): the export it downloads is
  // age-encrypted with it (`.zip.age`).
  fastify.post('/export/token', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { passphrase } = exportTokenBodySchema.parse(request.body ?? {})
    return { token: await createExportDownloadToken(request.user!.id, { passphrase }) }
  })

  // No HEAD route: a HEAD would redeem the download token and build the
  // whole export just to discard it.
  fastify.get('/export', { exposeHeadRoute: false, config: { exportDownloadToken: true } }, async (request, reply) => {
    if (requireAdmin(request, reply)) return

    const query = z
      .object({ includeMedia: z.enum(['true', 'false']).optional(), downloadToken: z.string().optional() })
      .parse(request.query)
    const archive = await buildExportArchive(query.includeMedia !== 'false', (err) => {
      request.log.error(err, 'export archive stream error')
    })
    const passphrase = request.exportPassphrase
    const body = passphrase ? await encryptStream(archive, { passphrase }) : archive

    const filename = `famlin-export-${new Date().toISOString().slice(0, 10)}.zip${passphrase ? '.age' : ''}`
    reply.header('content-type', passphrase ? 'application/octet-stream' : 'application/zip')
    reply.header('content-disposition', `attachment; filename="${filename}"`)
    reply.header('cache-control', 'no-store')

    // finalize() returns a promise (archiver v8) — fire it after attaching
    // the archive to the response so bytes start streaming immediately;
    // a rejection is caught here in addition to the 'error' listener above
    // so it can never surface as an unhandled rejection.
    archive.finalize().catch((err) => {
      request.log.error(err, 'export archive finalize error')
    })
    return reply.send(body)
  })
}
