import fs from 'node:fs/promises'
import os from 'node:os'
import { randomUUID } from 'node:crypto'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { prisma } from '../src/db.js'
import { claimScheduledRun, runScheduledJob } from '../src/services/jobRuns.js'
import {
  NOTIFICATION_RETENTION_DAYS,
  PUSH_LOG_RETENTION_DAYS,
  pruneNotifications,
} from '../src/services/notifications.js'
import { buildExportArchive } from '../src/services/export.js'
import { immichProvider } from '../src/services/media/immich.js'
import { updateSettings } from '../src/services/settings.js'
import { createUser, createGroupWithMember, createPost } from './helpers.js'

const DAY_MS = 24 * 60 * 60 * 1000
const MINUTE_MS = 60_000

afterEach(() => {
  vi.restoreAllMocks()
})

describe('claimScheduledRun (one replica per scheduled tick)', () => {
  it('lets exactly one of several concurrent claims through', async () => {
    const claims = await Promise.all(Array.from({ length: 8 }, () => claimScheduledRun('onThisDay', 30 * MINUTE_MS)))
    expect(claims.filter(Boolean)).toHaveLength(1)
  })

  it('refuses a second claim inside the gap and allows one after it', async () => {
    expect(await claimScheduledRun('newAssets', 30 * MINUTE_MS)).toBe(true)
    expect(await claimScheduledRun('newAssets', 30 * MINUTE_MS)).toBe(false)

    await prisma.jobStatus.update({
      where: { job: 'newAssets' },
      data: { lastStartedAt: new Date(Date.now() - 31 * MINUTE_MS), lastFinishedAt: new Date() },
    })
    expect(await claimScheduledRun('newAssets', 30 * MINUTE_MS)).toBe(true)
  })

  it('does not start a long job again while its previous run is unfinished', async () => {
    expect(await claimScheduledRun('mediaMirror', 5 * MINUTE_MS, 120 * MINUTE_MS)).toBe(true)
    // Past the gap, but the run that claimed it has not finished.
    await prisma.jobStatus.update({
      where: { job: 'mediaMirror' },
      data: { lastStartedAt: new Date(Date.now() - 20 * MINUTE_MS), lastFinishedAt: null },
    })
    expect(await claimScheduledRun('mediaMirror', 5 * MINUTE_MS, 120 * MINUTE_MS)).toBe(false)

    // A replica that died mid-run must not block the job for good.
    await prisma.jobStatus.update({
      where: { job: 'mediaMirror' },
      data: { lastStartedAt: new Date(Date.now() - 121 * MINUTE_MS) },
    })
    expect(await claimScheduledRun('mediaMirror', 5 * MINUTE_MS, 120 * MINUTE_MS)).toBe(true)
  })

  it('runScheduledJob skips the work when another replica holds the claim', async () => {
    const work = vi.fn(async () => 3)
    expect(await runScheduledJob('updateCheck', { minGapMs: 30 * MINUTE_MS }, work)).toBe(3)
    expect(await runScheduledJob('updateCheck', { minGapMs: 30 * MINUTE_MS }, work)).toBeNull()
    expect(work).toHaveBeenCalledTimes(1)
  })
})

describe('pruneNotifications', () => {
  it('drops history past its retention and keeps the rest', async () => {
    const user = await createUser()
    const now = new Date()
    const daysAgo = (days: number) => new Date(now.getTime() - days * DAY_MS)
    await prisma.notification.createMany({
      data: [
        { userId: user.id, type: 'new_post', message: 'old', createdAt: daysAgo(NOTIFICATION_RETENTION_DAYS + 1) },
        { userId: user.id, type: 'new_post', message: 'recent', createdAt: daysAgo(NOTIFICATION_RETENTION_DAYS - 1) },
      ],
    })
    const log = { notifyType: 'new_post', recipientCount: 1, tokenCount: 1, successCount: 1, failureCount: 0 }
    await prisma.pushDeliveryLog.createMany({
      data: [
        { ...log, createdAt: daysAgo(PUSH_LOG_RETENTION_DAYS + 1) },
        { ...log, createdAt: daysAgo(PUSH_LOG_RETENTION_DAYS - 1) },
      ],
    })

    expect(await pruneNotifications(now)).toEqual({ notifications: 1, pushLog: 1 })
    expect((await prisma.notification.findMany()).map((n) => n.message)).toEqual(['recent'])
    expect(await prisma.pushDeliveryLog.count()).toBe(1)
  })
})

describe('buildExportArchive', () => {
  const scratchDirs = async () => (await fs.readdir(os.tmpdir())).filter((name) => name.startsWith('famlin-export-'))

  async function readArchive(archive: Awaited<ReturnType<typeof buildExportArchive>>) {
    const chunks: Buffer[] = []
    archive.on('data', (chunk: Buffer) => chunks.push(chunk))
    const done = new Promise<void>((resolve, reject) => {
      archive.on('close', resolve)
      archive.on('error', reject)
    })
    await archive.finalize()
    await done
    return Buffer.concat(chunks).toString('latin1')
  }

  // Store-mode zip: an entry's bytes sit verbatim after its local header, and
  // a spooled table is one row per line, so "\n]" only ends the array.
  function entry(body: string, name: string) {
    const start = body.indexOf('[', body.indexOf(name))
    return JSON.parse(body.slice(start, body.indexOf('\n]', start) + 2))
  }

  it('writes a table larger than one batch completely and removes its scratch files', async () => {
    const before = await scratchDirs()
    const author = await createUser()
    const group = await createGroupWithMember(author)
    const post = await createPost({ groupId: group.id, authorId: author.id })
    const total = 2300
    await prisma.comment.createMany({
      data: Array.from({ length: total }, (_, i) => ({ postId: post.id, authorId: author.id, content: `c-${i}` })),
    })

    const archive = await buildExportArchive(false, (err) => {
      throw err
    })
    const body = await readArchive(archive)

    const comments = entry(body, 'data/comments.json') as { id: string; content: string }[]
    expect(comments).toHaveLength(total)
    expect(new Set(comments.map((c) => c.id)).size).toBe(total)
    expect(new Set(comments.map((c) => c.content)).size).toBe(total)
    expect(body).toContain(`"comments": ${total}`)

    await vi.waitFor(async () => expect(await scratchDirs()).toEqual(before))
  })

  it('removes its scratch files when the archive is abandoned', async () => {
    const before = await scratchDirs()
    const archive = await buildExportArchive(false, () => {})
    expect((await scratchDirs()).length).toBe(before.length + 1)
    archive.abort()
    await vi.waitFor(async () => expect(await scratchDirs()).toEqual(before))
  })
})

describe('Immich album listing', () => {
  it('follows nextPage until the album is read completely', async () => {
    await updateSettings({ immichServerUrl: 'http://immich.test', immichApiKey: 'key' })
    const pages: Record<string, { ids: string[]; nextPage: string | null }> = {
      first: { ids: ['a1', 'a2'], nextPage: '2' },
      '2': { ids: ['a3', 'a4'], nextPage: '3' },
      '3': { ids: ['a5'], nextPage: null },
    }
    const requested: unknown[] = []
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: unknown, init: unknown) => {
      expect(String(url)).toMatch(/\/search\/metadata$/)
      const body = JSON.parse((init as RequestInit).body as string) as { page?: unknown }
      requested.push(body.page)
      const page = pages[body.page === undefined ? 'first' : String(body.page)]
      return Response.json({
        assets: {
          items: page.ids.map((id) => ({ id, type: 'IMAGE', width: 1, height: 1 })),
          nextPage: page.nextPage,
        },
      })
    })

    const assets = await immichProvider.listAlbumAssets(randomUUID())
    expect(assets.map((a) => a.id)).toEqual(['a1', 'a2', 'a3', 'a4', 'a5'])
    // Immich hands nextPage out as a string and only accepts a number back.
    expect(requested).toEqual([undefined, 2, 3])
  })

  it('reads an album once for a burst of concurrent asset checks', async () => {
    await updateSettings({ immichServerUrl: 'http://immich.test', immichApiKey: 'key' })
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return Response.json({ assets: { items: [{ id: 'x1', type: 'IMAGE', width: 1, height: 1 }], nextPage: null } })
    })
    const albumId = randomUUID()
    const results = await Promise.all(Array.from({ length: 25 }, () => immichProvider.isAssetInAlbum(albumId, 'x1')))
    expect(results.every(Boolean)).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
