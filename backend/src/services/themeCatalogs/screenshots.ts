import fsp from 'fs/promises'
import path from 'path'
import sharp from 'sharp'
import { uploadsDir } from '../../config.js'
import { prisma } from '../../db.js'
import { downloadAsset, sha256Hex, type ReleaseAsset } from './github.js'

// Catalog screenshots (issue #542): author-supplied preview images listed in
// catalog.json, shown in the admin's catalog overview and, for an installed
// theme, in the members' theme store (GET /api/themes/:id/screenshots/:n,
// routes/themes.ts). Each one is
// downloaded, checked against its sha256, decoded and re-encoded to WebP
// (never served as received) and stored under
// uploads/themes/_catalogs/<catalogId>/<themeId>/<version>/<n>.webp. A theme
// id starts with a letter, so `_catalogs` can never collide with one. Every
// problem is fail-soft: the screenshot is simply omitted.

export const SCREENSHOT_MAX_BYTES = 500 * 1024
export const SCREENSHOT_MAX_WIDTH = 1200
const SCREENSHOT_MAX_INPUT_PIXELS = 2400 * 2400
export const CATALOGS_DIR_NAME = '_catalogs'
export const catalogsRoot = path.join(uploadsDir, 'themes', CATALOGS_DIR_NAME)
export const SCREENSHOT_INDEX_RE = /^[0-2]$/

export const SCREENSHOT_DEVICES = ['desktop', 'mobile'] as const
export type ScreenshotDevice = (typeof SCREENSHOT_DEVICES)[number]

export interface ScreenshotEntry {
  id: string
  version: string
  screenshots?: { asset: string; sha256: string; alt: Record<string, string>; device?: ScreenshotDevice }[]
}

// What a client is told about stored screenshot `n` of a catalog entry (or an
// installed theme's manifest, which is the entry it was installed from).
export function screenshotInfo(
  entry: { name: Record<string, string>; screenshots?: ScreenshotEntry['screenshots'] },
  n: number
): { n: number; alt: Record<string, string>; device?: ScreenshotDevice } {
  const shot = entry.screenshots?.[n]
  const device = SCREENSHOT_DEVICES.find((d) => d === shot?.device)
  return { n, alt: shot?.alt ?? entry.name, ...(device ? { device } : {}) }
}

export const screenshotDir = (catalogId: string, themeId: string, version: string) =>
  path.join(catalogsRoot, catalogId, themeId, version)

// Syncs and deletes touch the same tree; one at a time keeps a refresh and a
// delete from racing.
let queue: Promise<unknown> = Promise.resolve()
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

// Screenshots that failed (same sha256) are not retried on every refresh for a day.
const FAILURE_TTL_MS = 24 * 60 * 60 * 1000
const failures = new Map<string, number>()
export const clearScreenshotFailures = () => failures.clear()

// Resolves once every queued sync/delete/sweep has finished (tests).
export async function drainScreenshotQueue(): Promise<void> {
  let seen: Promise<unknown>
  do {
    seen = queue
    await seen
  } while (seen !== queue)
}

async function reencode(bytes: Buffer): Promise<Buffer> {
  const image = sharp(bytes, { failOn: 'truncated', limitInputPixels: SCREENSHOT_MAX_INPUT_PIXELS })
  const meta = await image.metadata()
  if (meta.format !== 'png' && meta.format !== 'webp') throw new Error('unsupported')
  // Orientation is applied, then metadata is dropped (sharp's default).
  return image
    .rotate()
    .resize({ width: SCREENSHOT_MAX_WIDTH, withoutEnlargement: true })
    .webp({ quality: 82 })
    .toBuffer()
}

async function readText(file: string): Promise<string | null> {
  try {
    return (await fsp.readFile(file, 'utf8')).trim()
  } catch {
    return null
  }
}

async function syncEntry(
  catalogId: string,
  entry: ScreenshotEntry,
  fetchShot: (asset: string) => Promise<Buffer>,
  assetNames: Set<string>
): Promise<void> {
  const dir = screenshotDir(catalogId, entry.id, entry.version)
  const shots = entry.screenshots ?? []
  const keep = new Set<string>()
  for (const [n, shot] of shots.entries()) {
    const webp = path.join(dir, `${n}.webp`)
    const stamp = path.join(dir, `${n}.sha256`)
    const wanted = shot.sha256.toLowerCase()
    keep.add(`${n}.webp`).add(`${n}.sha256`)
    try {
      if ((await readText(stamp)) === wanted && (await fsp.stat(webp).catch(() => null))) continue
      const failKey = `${catalogId}/${entry.id}/${entry.version}/${n}/${wanted}`
      const failedAt = failures.get(failKey)
      if (failedAt && Date.now() - failedAt < FAILURE_TTL_MS) throw new Error('recently failed')
      if (!assetNames.has(shot.asset)) throw new Error('missing')
      let out: Buffer
      try {
        const bytes = await fetchShot(shot.asset)
        if (sha256Hex(bytes) !== wanted) throw new Error('checksum')
        out = await reencode(bytes)
      } catch (err) {
        failures.set(failKey, Date.now())
        throw err
      }
      await fsp.mkdir(dir, { recursive: true })
      await fsp.writeFile(`${webp}.tmp`, out)
      await fsp.rename(`${webp}.tmp`, webp)
      await fsp.writeFile(stamp, wanted)
    } catch {
      keep.delete(`${n}.webp`)
      keep.delete(`${n}.sha256`)
      await fsp.rm(webp, { force: true })
      await fsp.rm(stamp, { force: true })
    }
  }
  // Files of a screenshot that is gone or failed.
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    if (!keep.has(name)) await fsp.rm(path.join(dir, name), { recursive: true, force: true })
  }
}

// Downloads/refreshes every listed screenshot of a catalog and prunes what is
// no longer listed. The screenshots of the version a theme is *installed* at
// are kept too (until it is updated or removed), so the members' store keeps
// showing what they would actually get while an update is pending. Never throws.
export function syncCatalogScreenshots(
  catalogId: string,
  entries: ScreenshotEntry[],
  assets: ReleaseAsset[],
  repo: { owner: string; repo: string; token: string | null }
): Promise<void> {
  return serialized(async () => {
    try {
      // Deleted while this was queued: do not recreate its folder.
      if (!(await prisma.themeCatalog.findUnique({ where: { id: catalogId }, select: { id: true } }))) return
      const byName = new Map(assets.map((a) => [a.name, a]))
      const fetchShot = (name: string) =>
        downloadAsset(repo.owner, repo.repo, byName.get(name)!, repo.token, SCREENSHOT_MAX_BYTES)
      const root = path.join(catalogsRoot, catalogId)
      const wantedVersions = new Map(entries.map((e) => [e.id, new Set([e.version])]))
      const installed = await prisma.installedTheme.findMany({
        where: { catalogId },
        select: { id: true, version: true },
      })
      // Also when the entry is gone from the catalog: the theme stays installed.
      for (const t of installed) wantedVersions.set(t.id, (wantedVersions.get(t.id) ?? new Set()).add(t.version))
      for (const themeId of await fsp.readdir(root).catch(() => [])) {
        const versions = wantedVersions.get(themeId)
        if (!versions) {
          await fsp.rm(path.join(root, themeId), { recursive: true, force: true })
          continue
        }
        for (const v of await fsp.readdir(path.join(root, themeId)).catch(() => [])) {
          if (!versions.has(v)) await fsp.rm(path.join(root, themeId, v), { recursive: true, force: true })
        }
      }
      for (const entry of entries) {
        try {
          await syncEntry(catalogId, entry, fetchShot, new Set(byName.keys()))
        } catch {
          // fail-soft per theme
        }
      }
    } catch {
      // fail-soft
    }
  })
}

// Removes `_catalogs/<id>` folders whose catalog row no longer exists.
export function sweepOrphanCatalogScreenshots(): Promise<void> {
  return serialized(async () => {
    try {
      const dirs = await fsp.readdir(catalogsRoot).catch(() => [])
      if (dirs.length === 0) return
      const rows = await prisma.themeCatalog.findMany({ select: { id: true } })
      const known = new Set(rows.map((r) => r.id))
      for (const d of dirs) {
        if (!known.has(d)) await fsp.rm(path.join(catalogsRoot, d), { recursive: true, force: true })
      }
    } catch {
      // fail-soft
    }
  })
}

export function removeCatalogScreenshots(catalogId: string): Promise<void> {
  return serialized(() => fsp.rm(path.join(catalogsRoot, catalogId), { recursive: true, force: true }))
}

// Indexes (into the entry's screenshots list) that are stored.
export async function storedScreenshotIndexes(catalogId: string, themeId: string, version: string): Promise<number[]> {
  const names = await fsp.readdir(screenshotDir(catalogId, themeId, version)).catch(() => [])
  return names
    .map((n) => /^([0-2])\.webp$/.exec(n)?.[1])
    .filter((n): n is string => !!n)
    .map(Number)
    .sort()
}
