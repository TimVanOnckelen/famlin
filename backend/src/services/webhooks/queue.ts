import { randomUUID } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { prisma } from '../../db.js'
import { webhookConfig } from './config.js'
import { sendWebhook } from './sender.js'
import type { WebhookDeliveryEvent } from './events.js'

// The delivery queue is the WebhookDelivery table itself: every attempt is a
// row, and the `pending` rows whose nextAttemptAt is due are the work. Nothing
// here runs in the request that caused the event — enqueueing is one insert
// and the sending happens in the worker started from server.ts.

export interface WebhookPayload {
  id: string
  event: WebhookDeliveryEvent
  occurredAt: string
  groupId: string
  data: Record<string, unknown>
}

let nudgeWorker: (() => void) | null = null

// Inserts the first attempt of a delivery. Returns the delivery id (the
// payload's `id`, stable across retries).
export async function enqueueWebhookDelivery(
  webhookId: string,
  event: WebhookDeliveryEvent,
  groupId: string,
  data: Record<string, unknown>,
  now = new Date()
): Promise<string> {
  const deliveryId = randomUUID()
  const payload: WebhookPayload = { id: deliveryId, event, occurredAt: now.toISOString(), groupId, data }
  await prisma.webhookDelivery.create({
    data: {
      webhookId,
      deliveryId,
      event,
      payload: payload as unknown as Prisma.InputJsonValue,
      attempt: 1,
      status: 'pending',
      nextAttemptAt: now,
    },
  })
  nudgeWorker?.()
  return deliveryId
}

async function recordFailure(webhookId: string): Promise<void> {
  const updated = await prisma.webhook.update({
    where: { id: webhookId },
    data: { consecutiveFailures: { increment: 1 } },
    select: { consecutiveFailures: true, enabled: true },
  })
  if (updated.enabled && updated.consecutiveFailures >= webhookConfig.autoDisableAfter) {
    await prisma.$transaction([
      prisma.webhook.update({ where: { id: webhookId }, data: { enabled: false, disabledReason: 'auto' } }),
      prisma.webhookDelivery.deleteMany({ where: { webhookId, status: { in: ['pending', 'sending'] } } }),
    ])
  }
}

interface ClaimedRow {
  id: string
  webhookId: string
  deliveryId: string
  event: string
  payload: Prisma.JsonValue
  attempt: number
}

async function attemptDelivery(row: ClaimedRow): Promise<void> {
  const webhook = await prisma.webhook.findUnique({ where: { id: row.webhookId } })
  const finishedAt = new Date()
  if (!webhook || !webhook.enabled) {
    // Disabled (or gone) while queued — don't send, don't retry.
    await prisma.webhookDelivery.updateMany({
      where: { id: row.id },
      data: { status: 'failed', errorCode: 'webhook_disabled', nextAttemptAt: null, attemptedAt: finishedAt },
    })
    return
  }

  const result = await sendWebhook({
    url: webhook.url,
    secret: webhook.secret,
    event: row.event,
    deliveryId: row.deliveryId,
    body: JSON.stringify(row.payload),
  })

  const attemptedAt = new Date()
  if (result.ok) {
    await prisma.$transaction([
      prisma.webhookDelivery.updateMany({
        where: { id: row.id },
        data: {
          status: 'success',
          httpStatus: result.httpStatus,
          durationMs: result.durationMs,
          errorCode: null,
          nextAttemptAt: null,
          attemptedAt,
        },
      }),
      ...(row.event === 'webhook.test'
        ? []
        : [prisma.webhook.updateMany({ where: { id: webhook.id }, data: { consecutiveFailures: 0 } })]),
    ])
    return
  }

  // A test delivery is a one-shot probe: no retries, the admin just clicks again.
  const delay = row.event === 'webhook.test' ? undefined : webhookConfig.retryDelaysMs[row.attempt - 1]
  const nextAttemptAt = delay === undefined ? null : new Date(attemptedAt.getTime() + delay)
  await prisma.$transaction(async (tx) => {
    await tx.webhookDelivery.updateMany({
      where: { id: row.id },
      data: {
        status: 'failed',
        httpStatus: result.httpStatus,
        durationMs: result.durationMs,
        errorCode: result.errorCode,
        // The retry is its own row; a failed row never stays "scheduled".
        nextAttemptAt: null,
        attemptedAt,
      },
    })
    if (nextAttemptAt) {
      await tx.webhookDelivery.create({
        data: {
          webhookId: row.webhookId,
          deliveryId: row.deliveryId,
          event: row.event,
          payload: row.payload as Prisma.InputJsonValue,
          attempt: row.attempt + 1,
          status: 'pending',
          nextAttemptAt,
        },
      })
    }
  })
  // Only a delivery that has failed for good counts toward auto-disable;
  // test deliveries never touch the counter.
  if (!nextAttemptAt && row.event !== 'webhook.test') await recordFailure(webhook.id)
}

// One worker tick: sends every due delivery (up to a batch). Rows are claimed
// with a conditional pending -> sending update, so two overlapping ticks (or
// two processes) can never send the same row twice. Returns how many it sent.
export async function processDueWebhookDeliveries(now = new Date()): Promise<number> {
  // A crash mid-send leaves a 'sending' row behind; put it back in the queue.
  await prisma.webhookDelivery.updateMany({
    where: { status: 'sending', nextAttemptAt: { lt: new Date(now.getTime() - webhookConfig.staleSendingMs) } },
    data: { status: 'pending' },
  })

  const due = await prisma.webhookDelivery.findMany({
    where: { status: 'pending', nextAttemptAt: { lte: now } },
    orderBy: { nextAttemptAt: 'asc' },
    take: webhookConfig.batchSize,
    select: { id: true, webhookId: true, deliveryId: true, event: true, payload: true, attempt: true },
  })

  const claimed: ClaimedRow[] = []
  for (const row of due) {
    const claim = await prisma.webhookDelivery.updateMany({
      where: { id: row.id, status: 'pending' },
      data: { status: 'sending', nextAttemptAt: now },
    })
    if (claim.count === 1) claimed.push(row)
  }

  for (let i = 0; i < claimed.length; i += webhookConfig.concurrency) {
    await Promise.all(
      claimed
        .slice(i, i + webhookConfig.concurrency)
        .map((row) => attemptDelivery(row).catch((err) => console.error('Webhook delivery failed unexpectedly', err)))
    )
  }
  return claimed.length
}

// Starts the polling worker (server.ts only — tests drive
// processDueWebhookDeliveries() themselves). Returns a stop function.
export function startWebhookWorker(log: { error: (err: unknown, msg: string) => void }): () => void {
  let running = false
  let again = false
  const tick = () => {
    if (running) {
      // Something was enqueued mid-tick: go again right after it.
      again = true
      return
    }
    running = true
    processDueWebhookDeliveries()
      .catch((err) => log.error(err, 'webhook worker tick failed'))
      .finally(() => {
        running = false
        if (again) {
          again = false
          tick()
        }
      })
  }
  const interval = setInterval(tick, webhookConfig.pollIntervalMs)
  nudgeWorker = () => {
    setImmediate(tick)
  }
  return () => {
    clearInterval(interval)
    nudgeWorker = null
  }
}

export async function pruneWebhookDeliveries(now = new Date(), retentionDays = 30): Promise<number> {
  const cutoff = new Date(now.getTime() - retentionDays * 24 * 60 * 60 * 1000)
  const { count } = await prisma.webhookDelivery.deleteMany({ where: { createdAt: { lt: cutoff } } })
  return count
}
