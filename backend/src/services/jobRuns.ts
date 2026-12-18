import { Prisma } from '@prisma/client'
import { prisma } from '../db.js'
import { config } from '../config.js'

// Every background job the admin status panel reports on. The ids are
// persisted as JobStatus primary keys — don't rename them.
export const JOB_IDS = [
  'onThisDay',
  'newAssets',
  'expireStories',
  'backup',
  'systemAlerts',
  'updateCheck',
  'pruneDiagnosticReports',
  'pruneWebhookDeliveries',
  'pruneNotifications',
  'themeCatalogCheck',
  'mediaMirror',
  'uploadScopeBackfill',
] as const
export type JobId = (typeof JOB_IDS)[number]

const MAX_ERROR_LENGTH = 500

// A job's error message is shown to admins in the status panel (it's what
// makes a failing pg_dump diagnosable), so keep it short and make sure the
// database password can never end up in it, whatever a child process echoes.
export function sanitizeJobError(err: unknown): string {
  let message = err instanceof Error ? err.message : String(err)
  try {
    const password = new URL(config.DATABASE_URL).password
    if (password) message = message.split(decodeURIComponent(password)).join('***').split(password).join('***')
  } catch {
    // An unparseable DATABASE_URL can't have leaked into the message either.
  }
  return message.length > MAX_ERROR_LENGTH ? `${message.slice(0, MAX_ERROR_LENGTH)}…` : message
}

// Wraps one run of a job: marks it started, then records its outcome
// (duration, error, and whatever `details` the job returns) on the job's
// single JobStatus row. Rethrows the job's error so callers keep their own
// logging. Bookkeeping failures are swallowed — a status-table hiccup must
// never fail the job itself.
export async function recordJobRun<T>(
  job: JobId,
  fn: () => Promise<T>,
  details?: (result: T) => Prisma.InputJsonValue | undefined
): Promise<T> {
  const startedAt = new Date()
  await prisma.jobStatus
    .upsert({
      where: { job },
      create: { job, lastStartedAt: startedAt },
      update: { lastStartedAt: startedAt, lastFinishedAt: null, lastOk: null, lastError: null, lastDurationMs: null },
    })
    .catch((err) => console.error(`Failed to record start of job ${job}`, err))

  try {
    const result = await fn()
    const finishedAt = new Date()
    await prisma.jobStatus
      .update({
        where: { job },
        data: {
          lastFinishedAt: finishedAt,
          lastOk: true,
          lastDurationMs: finishedAt.getTime() - startedAt.getTime(),
          lastSuccessAt: finishedAt,
          lastDetails: details?.(result) ?? Prisma.DbNull,
        },
      })
      .catch((err) => console.error(`Failed to record result of job ${job}`, err))
    return result
  } catch (err) {
    const finishedAt = new Date()
    await prisma.jobStatus
      .update({
        where: { job },
        data: {
          lastFinishedAt: finishedAt,
          lastOk: false,
          lastError: sanitizeJobError(err),
          lastDurationMs: finishedAt.getTime() - startedAt.getTime(),
          lastFailureAt: finishedAt,
          lastDetails: Prisma.DbNull,
        },
      })
      .catch((e) => console.error(`Failed to record failure of job ${job}`, e))
    throw err
  }
}

// Lets a scheduled job run on exactly one replica. Every replica's cron fires
// at the same moment; this atomically moves the job's `lastStartedAt` forward
// and only the replica whose statement did so gets `true`. `minGapMs` is how
// long after a start no other start is accepted (well under the schedule's
// period, well over clock skew between replicas). With `staleAfterMs`, a run
// that is still in progress (no `lastFinishedAt`) also blocks a new one until
// it is that old — for jobs that can outlast their own schedule. Uses the
// database clock, so replica clocks don't have to agree.
export async function claimScheduledRun(job: JobId, minGapMs: number, staleAfterMs?: number): Promise<boolean> {
  const gap = Math.round(minGapMs)
  const stale = staleAfterMs === undefined ? null : Math.round(staleAfterMs)
  const rows = await prisma.$queryRaw<{ job: string }[]>`
    INSERT INTO "JobStatus" ("job", "lastStartedAt")
    VALUES (${job}, now())
    ON CONFLICT ("job") DO UPDATE SET "lastStartedAt" = now()
    WHERE "JobStatus"."lastStartedAt" < now() - make_interval(secs => ${gap}::double precision / 1000)
      AND (
        ${stale}::double precision IS NULL
        OR "JobStatus"."lastFinishedAt" IS NOT NULL
        OR "JobStatus"."lastStartedAt" < now() - make_interval(secs => ${stale}::double precision / 1000)
      )
    RETURNING "job"`
  return rows.length > 0
}

// One scheduled run of a job: skipped (resolving `null`) when another replica
// already claimed this tick, recorded like any other run otherwise.
export async function runScheduledJob<T>(
  job: JobId,
  schedule: { minGapMs: number; staleAfterMs?: number },
  fn: () => Promise<T>,
  details?: (result: T) => Prisma.InputJsonValue | undefined
): Promise<T | null> {
  if (!(await claimScheduledRun(job, schedule.minGapMs, schedule.staleAfterMs))) return null
  return recordJobRun(job, fn, details)
}
