import type { Prisma, UploadSource, UserImmichConnection } from '@prisma/client'
import { prisma } from '../../db.js'
import { deleteUploadFiles } from '../uploads.js'
import { isRestoreRunning } from '../backup/index.js'
import { collectUploadReferences } from '../uploadScopeBackfill.js'
import { MediaProviderError } from '../media/types.js'
import { PersonalImmichError } from './errors.js'
import { keepSource } from './keep.js'
import { removeUploadReferences } from './references.js'
import { disconnectSources } from './sources.js'

// "Disconnect" (issue #660). The member picks what happens to shared media:
// 'keep' copies originals and videos into Famlin, 'remove' takes them out of
// everything that shows them. The connection row (and with it the key) is
// only deleted once that succeeded, or the member gave up on the failures.

// A claim not refreshed for this long belongs to a stopped or dead process.
const LEASE_MS = 2 * 60_000
const HEARTBEAT_MS = 20_000
const POLL_MS = 5_000

export async function startDisconnect(userId: string, mode: 'keep' | 'remove', skipFailed: boolean): Promise<void> {
  await prisma.$transaction(async (tx) => {
    // Waits for a share in progress (it holds FOR SHARE), so its items count.
    await tx.$queryRaw`SELECT id FROM "UserImmichConnection" WHERE "userId" = ${userId} FOR UPDATE`
    const row = await tx.userImmichConnection.findUnique({ where: { userId } })
    if (!row) throw new PersonalImmichError(404, 'immichNotConnected')
    if (row.disconnectStatus === 'running') throw new PersonalImmichError(409, 'immichDisconnecting')
    const selected = disconnectSources(row, mode)
    if (!(await tx.uploadSource.count({ where: selected }))) {
      await tx.userImmichConnection.delete({ where: { id: row.id } })
      return
    }
    await tx.uploadSource.updateMany({ where: selected, data: { keepError: null } })
    await tx.userImmichConnection.update({
      where: { id: row.id },
      data: {
        disconnectMode: mode,
        disconnectStatus: 'running',
        disconnectSkip: skipFailed,
        disconnectClaimedAt: null,
        // Removing needs nothing from Immich: forget the key right away.
        ...(mode === 'remove' ? { encryptedApiKey: null } : {}),
      },
    })
  })
}

// Throws once this run no longer owns the disconnect.
type Holds = (db?: Prisma.TransactionClient) => Promise<void>

async function removeSource(source: UploadSource, holds: Holds): Promise<void> {
  const upload = await prisma.upload.findUnique({ where: { assetKey: source.assetKey } })
  if (!upload) return
  await removeUploadReferences(source.assetKey, holds)
  await holds()
  await deleteUploadFiles(upload.mediaUrl ?? `/uploads/${source.assetKey}.jpg`)
  // Something posted in between would keep a dead address.
  if (!(await prisma.upload.count({ where: { assetKey: source.assetKey } }))) {
    await removeUploadReferences(source.assetKey)
  }
}

function errorCode(err: unknown): string {
  if (err instanceof PersonalImmichError) return err.code
  if (err instanceof MediaProviderError) return err.code === 'unauthorized' ? 'immichReconnect' : 'immichUnreachable'
  return 'copyFailed'
}

async function disconnect(row: UserImmichConnection, claim: Date, signal: AbortSignal, log: Log): Promise<void> {
  let claimedAt = claim
  // Every claim value this run wrote, so a heartbeat in between isn't a loss.
  const claims = new Set([claim.getTime()])
  const stopped = new AbortController()
  const holds: Holds = async (db = prisma) => {
    // Inside a transaction this also keeps the row as it is until the commit.
    if (db !== prisma) await db.$queryRaw`SELECT id FROM "UserImmichConnection" WHERE id = ${row.id} FOR SHARE`
    const current = await db.userImmichConnection.findUnique({ where: { id: row.id } })
    const at = current?.disconnectClaimedAt?.getTime()
    if (isRestoreRunning() || current?.disconnectStatus !== 'running' || at === undefined || !claims.has(at)) {
      stopped.abort()
      throw new Error('This disconnect run was taken over or cancelled')
    }
  }
  // The claim is ours only while nobody else took it and the member didn't
  // cancel (a new key cancels a disconnect).
  const refresh = async () => {
    const next = new Date()
    claims.add(next.getTime())
    const { count } = await prisma.userImmichConnection.updateMany({
      where: { id: row.id, disconnectStatus: 'running', disconnectClaimedAt: claimedAt },
      data: { disconnectClaimedAt: next },
    })
    if (count) claimedAt = next
    // A restore replaces everything this run is working on.
    if (!count || isRestoreRunning()) stopped.abort()
  }
  let beating = Promise.resolve()
  const beat = () => (beating = beating.then(refresh).catch((err) => log.warn(err, 'Disconnect heartbeat failed')))
  const heartbeat = setInterval(beat, HEARTBEAT_MS)
  heartbeat.unref()
  const abort = AbortSignal.any([signal, stopped.signal])

  try {
    const selected = disconnectSources(row, row.disconnectMode)
    const sources = await prisma.uploadSource.findMany({ where: selected, orderBy: { createdAt: 'asc' } })
    let referenced: Set<string> | undefined
    for (const source of sources) {
      await beat()
      if (abort.aborted) return
      try {
        if (row.disconnectMode === 'remove') {
          await removeSource(source, holds)
          continue
        }
        const upload = await prisma.upload.findUnique({ where: { assetKey: source.assetKey } })
        // Copies take a while and members keep posting meanwhile, so look
        // again (after reading `bound`) before treating an item as unused.
        if (!referenced?.has(source.assetKey)) referenced = new Set((await collectUploadReferences()).keys())
        if (referenced.has(source.assetKey)) {
          await keepSource(source, { signal: abort, check: () => holds() })
          continue
        }
        // Never posted: nothing to keep it for.
        if (!upload?.bound) await removeSource(source, holds)
        else {
          // Nothing shows it any more. The files stay, in case a place that
          // uses it was missed.
          await prisma.$transaction(async (tx) => {
            await holds(tx)
            await tx.uploadSource.deleteMany({ where: { assetKey: source.assetKey } })
          })
        }
      } catch (err) {
        // Stopped, not failed: whoever picks it up next does it again.
        if (abort.aborted) return
        log.warn(err, 'Disconnect could not handle a shared item')
        await prisma.uploadSource.updateMany({
          where: { assetKey: source.assetKey },
          data: { keepError: errorCode(err) },
        })
      }
    }
    await beating
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "UserImmichConnection" WHERE id = ${row.id} FOR UPDATE`
      const current = await tx.userImmichConnection.findUnique({ where: { id: row.id } })
      if (current?.disconnectStatus !== 'running' || current.disconnectClaimedAt?.getTime() !== claimedAt.getTime()) {
        return
      }
      const left = await tx.uploadSource.count({ where: selected })
      if (!left || current.disconnectSkip) await tx.userImmichConnection.delete({ where: { id: row.id } })
      else {
        await tx.userImmichConnection.update({
          where: { id: row.id },
          data: { disconnectStatus: 'failed', disconnectClaimedAt: null },
        })
      }
    })
  } finally {
    clearInterval(heartbeat)
    await beating
    // Shutting down: let the next start continue at once.
    if (signal.aborted) {
      await prisma.userImmichConnection.updateMany({
        where: { id: row.id, disconnectClaimedAt: claimedAt },
        data: { disconnectClaimedAt: null },
      })
    }
  }
}

type Log = { warn: (error: unknown, message: string) => void }

// Several members at once, so one long copy doesn't hold up everyone else.
const CONCURRENCY = 3
const active = new Map<string, Promise<void>>()

// Starts waiting disconnects until CONCURRENCY are running.
async function startWaiting(signal: AbortSignal, log: Log, seen: Set<string>): Promise<void> {
  while (!signal.aborted && !isRestoreRunning() && active.size < CONCURRENCY) {
    const free = [{ disconnectClaimedAt: null }, { disconnectClaimedAt: { lt: new Date(Date.now() - LEASE_MS) } }]
    const row = await prisma.userImmichConnection.findFirst({
      where: { disconnectStatus: 'running', id: { notIn: [...seen, ...active.keys()] }, OR: free },
    })
    if (!row) return
    seen.add(row.id)
    const claim = new Date()
    const claimed = await prisma.userImmichConnection.updateMany({
      where: { id: row.id, disconnectStatus: 'running', OR: free },
      data: { disconnectClaimedAt: claim },
    })
    if (!claimed.count) continue
    const run = disconnect(row, claim, signal, log)
      .catch((err) => log.warn(err, 'Personal Immich disconnect failed'))
      .finally(() => active.delete(row.id))
    active.set(row.id, run)
  }
}

let queue: Promise<void> = Promise.resolve()

function fill(signal: AbortSignal, log: Log, seen: Set<string>): Promise<void> {
  const next = queue.then(() => startWaiting(signal, log, seen))
  queue = next.catch(() => {})
  return next
}

// What tests call: returns once everything waiting has been worked on.
export async function runPersonalImmichDisconnects(
  signal: AbortSignal = new AbortController().signal,
  log: Log = { warn: (error, message) => console.warn(message, error) }
): Promise<void> {
  const seen = new Set<string>()
  for (;;) {
    await fill(signal, log, seen)
    if (!active.size) return
    await Promise.race(active.values())
  }
}

export function startPersonalImmichDisconnectWorker(log: Log) {
  const stop = new AbortController()
  const tick = () => {
    if (stop.signal.aborted) return
    fill(stop.signal, log, new Set()).catch((err) => log.warn(err, 'Personal Immich disconnect worker failed'))
  }
  const timer = setInterval(tick, POLL_MS)
  timer.unref()
  tick()
  return async () => {
    stop.abort()
    clearInterval(timer)
    await queue
    await Promise.all(active.values())
  }
}
