import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { prisma } from '../db.js'
import { requireAdminSession } from '../plugins/auth.js'
import { getT } from '../i18n/index.js'
import { paginate, paginationArgs } from '../services/pagination.js'
import { paginationQuerySchema } from '../types.js'
import { isWebhookEvent, WEBHOOK_EVENTS } from '../services/webhooks/events.js'
import { generateWebhookSecret } from '../services/webhooks/signing.js'
import { validateWebhookUrl, WebhookUrlError } from '../services/webhooks/addressGuard.js'
import { enqueueWebhookDelivery } from '../services/webhooks/queue.js'

// Outbound webhook management (issue #500), registered from inside
// routes/admin.ts so its authentication hook applies. Every handler is
// signed-in-admin only: an admin API token must not be able to point family
// events at its own server. The URL and secret are credentials — the DTO
// carries only the URL's host, and the secret is returned exactly once (on
// create, rotate, or a URL change).

const idParams = z.object({ id: z.string().min(1).max(100) })
const eventsSchema = z
  .array(z.string().max(64))
  .min(1)
  .max(WEBHOOK_EVENTS.length + 8)
const createBody = z.object({
  groupId: z.string().min(1).max(100),
  url: z.string().min(1).max(2048),
  events: eventsSchema,
  enabled: z.boolean().optional(),
})
const patchBody = z.object({
  url: z.string().min(1).max(2048).optional(),
  events: eventsSchema.optional(),
  enabled: z.boolean().optional(),
})

type WebhookRow = Awaited<ReturnType<typeof prisma.webhook.findFirstOrThrow>> & { group: { name: string } }

async function toDto(row: WebhookRow) {
  const last = await prisma.webhookDelivery.findFirst({
    where: { webhookId: row.id, status: { in: ['success', 'failed'] } },
    orderBy: [{ attemptedAt: 'desc' }, { createdAt: 'desc' }],
    select: { status: true, httpStatus: true, attemptedAt: true, createdAt: true },
  })
  let urlHost = ''
  try {
    urlHost = new URL(row.url).host
  } catch {
    // Stored URLs were validated; an unparsable one just shows no host.
  }
  return {
    id: row.id,
    groupId: row.groupId,
    groupName: row.group.name,
    urlHost,
    events: row.events,
    enabled: row.enabled,
    consecutiveFailures: row.consecutiveFailures,
    disabledReason: row.disabledReason === 'auto' ? ('auto' as const) : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    lastDelivery: last
      ? {
          status: last.status as 'success' | 'failed',
          httpStatus: last.httpStatus,
          at: (last.attemptedAt ?? last.createdAt).toISOString(),
        }
      : null,
  }
}

export default async function adminWebhookRoutes(fastify: FastifyInstance) {
  const include = { group: { select: { name: true } } } as const

  // Sends the translated error for a rejected URL.
  function urlError(request: Parameters<typeof getT>[0], reply: import('fastify').FastifyReply, err: unknown) {
    if (!(err instanceof WebhookUrlError)) throw err
    return reply.status(400).send({ error: getT(request)(`errors.${err.code}`), code: err.code })
  }

  function validEvents(events: string[]) {
    const unique = [...new Set(events)]
    return unique.every(isWebhookEvent) ? unique : null
  }

  fastify.get('/webhooks/events', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    return { items: [...WEBHOOK_EVENTS] }
  })

  fastify.get('/webhooks', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { groupId } = z.object({ groupId: z.string().max(100).optional() }).parse(request.query)
    const rows = await prisma.webhook.findMany({
      where: groupId ? { groupId } : {},
      orderBy: { createdAt: 'asc' },
      include,
    })
    return { items: await Promise.all(rows.map(toDto)) }
  })

  fastify.post('/webhooks', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const t = getT(request)
    const body = createBody.parse(request.body)
    const events = validEvents(body.events)
    if (!events) return reply.status(400).send({ error: t('errors.unknownWebhookEvent'), code: 'unknownWebhookEvent' })

    const group = await prisma.group.findUnique({ where: { id: body.groupId }, select: { id: true } })
    if (!group) return reply.status(404).send({ error: t('errors.groupNotFound') })

    let url: string
    try {
      url = await validateWebhookUrl(body.url)
    } catch (err) {
      return urlError(request, reply, err)
    }

    const secret = generateWebhookSecret()
    const row = await prisma.webhook.create({
      data: {
        groupId: body.groupId,
        url,
        secret,
        events,
        enabled: body.enabled ?? true,
        createdById: request.user!.id,
      },
      include,
    })
    return reply.status(201).send({ webhook: await toDto(row), secret })
  })

  fastify.patch('/webhooks/:id', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const t = getT(request)
    const { id } = idParams.parse(request.params)
    const body = patchBody.parse(request.body)

    const existing = await prisma.webhook.findUnique({ where: { id } })
    if (!existing) return reply.status(404).send({ error: t('errors.webhookNotFound'), code: 'webhookNotFound' })

    const data: Record<string, unknown> = {}
    if (body.events) {
      const events = validEvents(body.events)
      if (!events)
        return reply.status(400).send({ error: t('errors.unknownWebhookEvent'), code: 'unknownWebhookEvent' })
      data.events = events
    }

    // A new destination always gets a new secret, so a stolen admin session
    // can't redirect an already-trusted secret to its own server (the
    // applySecretWriteRules() reasoning for credential settings).
    let secret: string | undefined
    if (body.url !== undefined) {
      try {
        data.url = await validateWebhookUrl(body.url)
      } catch (err) {
        return urlError(request, reply, err)
      }
      if (data.url !== existing.url) {
        secret = generateWebhookSecret()
        data.secret = secret
      }
    }

    if (body.enabled === true && !existing.enabled) {
      data.enabled = true
      data.consecutiveFailures = 0
      data.disabledReason = null
    } else if (body.enabled === false && existing.enabled) {
      data.enabled = false
      data.disabledReason = null
    }

    // Queued events were meant for the old destination: drop them.
    const row = await prisma.$transaction(async (tx) => {
      if (data.url !== undefined && data.url !== existing.url) {
        await tx.webhookDelivery.deleteMany({ where: { webhookId: id, status: { in: ['pending', 'sending'] } } })
      }
      return tx.webhook.update({ where: { id }, data, include })
    })
    return { webhook: await toDto(row), ...(secret ? { secret } : {}) }
  })

  fastify.post('/webhooks/:id/rotate-secret', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = idParams.parse(request.params)
    const existing = await prisma.webhook.findUnique({ where: { id }, select: { id: true } })
    if (!existing) {
      return reply.status(404).send({ error: getT(request)('errors.webhookNotFound'), code: 'webhookNotFound' })
    }
    const secret = generateWebhookSecret()
    const row = await prisma.webhook.update({ where: { id }, data: { secret }, include })
    return { webhook: await toDto(row), secret }
  })

  fastify.delete('/webhooks/:id', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = idParams.parse(request.params)
    const { count } = await prisma.webhook.deleteMany({ where: { id } })
    if (count === 0) {
      return reply.status(404).send({ error: getT(request)('errors.webhookNotFound'), code: 'webhookNotFound' })
    }
    return reply.status(204).send()
  })

  fastify.post('/webhooks/:id/test', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const t = getT(request)
    const { id } = idParams.parse(request.params)
    const hook = await prisma.webhook.findUnique({ where: { id }, select: { id: true, groupId: true, enabled: true } })
    if (!hook) return reply.status(404).send({ error: t('errors.webhookNotFound'), code: 'webhookNotFound' })
    if (!hook.enabled) return reply.status(409).send({ error: t('errors.webhookDisabled'), code: 'webhookDisabled' })
    const deliveryId = await enqueueWebhookDelivery(hook.id, 'webhook.test', hook.groupId, {})
    return reply.status(202).send({ deliveryId })
  })

  fastify.get('/webhooks/:id/deliveries', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = idParams.parse(request.params)
    const { cursor, take } = paginationQuerySchema.parse(request.query)
    const hook = await prisma.webhook.findUnique({ where: { id }, select: { id: true } })
    if (!hook) {
      return reply.status(404).send({ error: getT(request)('errors.webhookNotFound'), code: 'webhookNotFound' })
    }
    const rows = await prisma.webhookDelivery.findMany({
      where: { webhookId: id },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...paginationArgs({ cursor, take }),
    })
    const page = paginate(rows, take)
    // A failed attempt "will retry" only while its successor is still queued.
    const failed = page.items.filter((r) => r.status === 'failed')
    const successors = failed.length
      ? await prisma.webhookDelivery.findMany({
          where: {
            webhookId: id,
            status: { in: ['pending', 'sending'] },
            OR: failed.map((r) => ({ deliveryId: r.deliveryId, attempt: r.attempt + 1 })),
          },
          select: { deliveryId: true, attempt: true, nextAttemptAt: true },
        })
      : []
    const successorOf = new Map(successors.map((s) => [`${s.deliveryId}:${s.attempt}`, s]))
    return {
      items: page.items.map((r) => {
        const next = r.status === 'failed' ? successorOf.get(`${r.deliveryId}:${r.attempt + 1}`) : undefined
        return {
          id: r.id,
          deliveryId: r.deliveryId,
          event: r.event,
          attempt: r.attempt,
          status: r.status === 'success' ? 'success' : r.status === 'failed' ? 'failed' : 'pending',
          willRetry: next !== undefined,
          httpStatus: r.httpStatus,
          durationMs: r.durationMs,
          errorCode: r.errorCode,
          payload: r.payload,
          createdAt: r.createdAt,
          nextAttemptAt: next ? next.nextAttemptAt : r.nextAttemptAt,
        }
      }),
      nextCursor: page.nextCursor,
    }
  })
}
