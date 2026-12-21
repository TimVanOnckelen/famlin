import { FastifyInstance } from 'fastify'
import { prisma } from '../db.js'
import { updateNotificationBodySchema } from '../types.js'
import i18n, { getT } from '../i18n/index.js'
import { findAccessibleConversation, visiblePrivateConversationIds } from '../services/chatConversations.js'
import { getAllSettings } from '../services/settings.js'
import { ntfyTitle, publishToNtfy } from '../services/notificationChannels/ntfy.js'

export default async function notificationRoutes(fastify: FastifyInstance) {
  // ntfy, the alternative to Expo push (services/notificationChannels/ntfy.ts):
  // whether the admin turned it on, the server members subscribe on, and the
  // caller's own topic. Authenticated rather than part of the public
  // /api/auth/notification-config, so the server address isn't advertised to
  // anyone who asks. The topic itself is set with PATCH /api/auth/me.
  fastify.get('/ntfy', { preHandler: [fastify.authenticate] }, async (request) => {
    const settings = await getAllSettings()
    const user = await prisma.user.findUnique({ where: { id: request.user!.id }, select: { ntfyTopic: true } })
    const enabled = settings.ntfyEnabled && !!settings.ntfyServerUrl
    return {
      enabled,
      serverUrl: enabled ? settings.ntfyServerUrl : null,
      topic: user?.ntfyTopic ?? null,
    }
  })

  // Sends a test notification to the caller's own topic, so a member can
  // check their subscription. Per-user rate limit (a preHandler after
  // authenticate, like GET /api/auth/me/export).
  fastify.post(
    '/ntfy/test',
    {
      preHandler: [fastify.authenticate],
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '10 minutes',
          hook: 'preHandler',
          keyGenerator: (request) => `ntfy-test:${request.user?.id ?? request.ip}`,
        },
      },
    },
    async (request, reply) => {
      const t = getT(request)
      const settings = await getAllSettings()
      const user = await prisma.user.findUnique({ where: { id: request.user!.id }, select: { ntfyTopic: true } })
      if (!settings.ntfyEnabled || !settings.ntfyServerUrl) {
        return reply.status(400).send({ error: t('errors.ntfyDisabled'), code: 'ntfyDisabled' })
      }
      if (!user?.ntfyTopic) {
        return reply.status(400).send({ error: t('errors.ntfyTopicMissing'), code: 'ntfyTopicMissing' })
      }
      const result = await publishToNtfy(settings, {
        topic: user.ntfyTopic,
        title: ntfyTitle(settings),
        message: i18n.getFixedT(settings.defaultLanguage)('notifications.ntfyTest'),
        tags: ['white_check_mark'],
      })
      if (!result.ok) {
        // 502, never 401/403: clients treat those as "this session is gone".
        return reply.status(502).send({ error: t(`errors.${result.error}`), code: result.error })
      }
      return { success: true }
    }
  )

  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request) => {
    const userId = request.user!.id
    const visibleConversationIds = await visiblePrivateConversationIds(userId)
    const notifications = await prisma.notification.findMany({
      where: {
        userId,
        OR: [
          { type: { not: 'new_direct_message' } },
          { type: 'new_direct_message', relatedChatConversationId: { in: visibleConversationIds } },
        ],
      },
      include: {
        post: {
          select: {
            id: true,
            groupId: true,
          },
        },
        story: {
          select: {
            id: true,
            groupId: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    })

    return notifications
  })

  fastify.get('/unread-count', { preHandler: [fastify.authenticate] }, async (request) => {
    const userId = request.user!.id
    const visibleConversationIds = await visiblePrivateConversationIds(userId)
    const count = await prisma.notification.count({
      where: {
        userId,
        readAt: null,
        OR: [
          { type: { not: 'new_direct_message' } },
          { type: 'new_direct_message', relatedChatConversationId: { in: visibleConversationIds } },
        ],
      },
    })

    return { count }
  })

  fastify.patch('/:id', { preHandler: [fastify.authenticate] }, async (request, reply) => {
    const { id } = request.params as { id: string }
    const body = updateNotificationBodySchema.parse(request.body)

    const notification = await prisma.notification.findUnique({ where: { id } })

    if (!notification || notification.userId !== request.user!.id) {
      return reply.status(404).send({ error: getT(request)('errors.notificationNotFound') })
    }
    if (
      notification.type === 'new_direct_message' &&
      (!notification.relatedChatConversationId ||
        !(await findAccessibleConversation(notification.relatedChatConversationId, request.user!.id)))
    ) {
      return reply.status(404).send({ error: getT(request)('errors.notificationNotFound') })
    }

    const updated = await prisma.notification.update({
      where: { id },
      data: { readAt: body.read ? new Date() : null },
    })

    return updated
  })

  fastify.post('/mark-all-read', { preHandler: [fastify.authenticate] }, async (request) => {
    await prisma.notification.updateMany({
      where: { userId: request.user!.id, readAt: null },
      data: { readAt: new Date() },
    })

    return { success: true }
  })
}
