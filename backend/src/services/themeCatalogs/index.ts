import crypto from 'crypto'
import fsp from 'fs/promises'
import path from 'path'
import { Prisma } from '@prisma/client'
import { z } from 'zod'
import { prisma } from '../../db.js'
import { uploadsDir } from '../../config.js'
import { getAllSettings, updateSettings } from '../settings.js'
import { BUILTIN_THEMES, DEFAULT_THEME_ID } from '../themes.js'
import {
  removeCatalogScreenshots,
  SCREENSHOT_DEVICES,
  screenshotInfo,
  storedScreenshotIndexes,
  sweepOrphanCatalogScreenshots,
  syncCatalogScreenshots,
} from './screenshots.js'
import { downloadAsset, fetchLatestRelease, sha256Hex, ThemeCatalogError, type ReleaseAsset } from './github.js'
import {
  FONT_ASSET_RE,
  packageContrastFailures,
  THEME_ID_RE,
  THEME_STYLES,
  THEME_TAGS,
  THEME_VERSION_RE,
  themeAuthorSchema,
  themePackageSchema,
  type ThemePackage,
} from './tokens.js'

export { ThemeCatalogError } from './github.js'

// Theme catalogs (issue #542): GitHub repos an admin follows for community
// themes. A repo's latest release publishes `catalog.json`, one
// `<id>-<version>.json` token package per theme and optional woff2 fonts
// (see the contract in docs/developers/architecture.md). Installing downloads
// and validates a package, stores its fonts under uploads/themes/ and its
// tokens in an InstalledTheme row; nothing is ever installed or updated
// without an admin clicking, and a package can carry tokens only, never CSS,
// markup or script.

export const CATALOG_MAX_BYTES = 256 * 1024
export const PACKAGE_MAX_BYTES = 64 * 1024
export const FONT_MAX_BYTES = 512 * 1024
const CATALOG_ASSET = 'catalog.json'
export const THEMES_DIR_NAME = 'themes'
export const themesDir = path.join(uploadsDir, THEMES_DIR_NAME)

const SHA256_RE = /^[0-9a-fA-F]{64}$/
// Same language-tag and length rules as the reference validator's metaSchema
// (famlin-themes, scripts/lib/schema.mjs); see tokens.ts.
const LANG_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8})?$/
const localized = (max: number) =>
  z
    .record(z.string().regex(LANG_RE), z.string().min(1).max(max))
    .refine((v) => typeof v.en === 'string' && Object.keys(v).length <= 12)

export const catalogEntrySchema = z.object({
  id: z.string().regex(THEME_ID_RE),
  version: z.string().regex(THEME_VERSION_RE),
  name: localized(40),
  description: localized(200),
  tags: z.array(z.enum(THEME_TAGS)).max(5).default([]),
  style: z.enum(THEME_STYLES),
  hasDark: z.boolean(),
  package: z.object({
    asset: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.json$/),
    sha256: z.string().regex(SHA256_RE),
  }),
  fonts: z
    .array(z.object({ asset: z.string().regex(FONT_ASSET_RE), sha256: z.string().regex(SHA256_RE) }))
    .max(4)
    .optional(),
  author: themeAuthorSchema.optional().catch(undefined),
  // Author-supplied previews, shown in the admin's catalog overview and, for
  // installed themes, in the members' theme store. `device` says whether one
  // shows the desktop or the phone layout (optional: older catalogs lack it,
  // and an unknown value is dropped, never the screenshot).
  // Fail-soft: an invalid list drops the screenshots, never the catalog.
  screenshots: z
    .array(
      z.object({
        asset: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,100}\.(png|webp)$/),
        sha256: z.string().regex(SHA256_RE),
        alt: localized(200),
        device: z.enum(SCREENSHOT_DEVICES).optional().catch(undefined),
      })
    )
    .max(3)
    .optional()
    .catch(undefined),
})
// Unknown keys on an entry or at the top level are stripped (zod's default),
// never rejected, so a newer catalog repo doesn't break an older Famlin; the
// theme package schema (tokens.ts) stays strict.
export type CatalogEntry = z.infer<typeof catalogEntrySchema>

const catalogSchema = z.object({
  schemaVersion: z.literal(1),
  themes: z.array(catalogEntrySchema).max(100),
})

// ---------------------------------------------------------------------------
// Fetching
// ---------------------------------------------------------------------------

interface LoadedCatalog {
  tag: string
  assets: ReleaseAsset[]
  entries: CatalogEntry[]
}

async function loadCatalog(owner: string, repo: string, token: string | null): Promise<LoadedCatalog> {
  const release = await fetchLatestRelease(owner, repo, token)
  const asset = release.assets.find((a) => a.name === CATALOG_ASSET)
  if (!asset) throw new ThemeCatalogError('catalogInvalid')
  let raw: unknown
  try {
    const bytes = await downloadAsset(owner, repo, asset, token, CATALOG_MAX_BYTES)
    raw = JSON.parse(bytes.toString('utf8'))
  } catch (err) {
    if (err instanceof ThemeCatalogError) {
      // Oversize / unreadable catalog = a bad catalog, not a bad theme.
      throw err.code === 'themeTooLarge' ? new ThemeCatalogError('catalogInvalid') : err
    }
    throw new ThemeCatalogError('catalogInvalid')
  }
  const parsed = catalogSchema.safeParse(raw)
  if (!parsed.success) throw new ThemeCatalogError('catalogInvalid')
  const ids = parsed.data.themes.map((t) => t.id)
  if (new Set(ids).size !== ids.length) throw new ThemeCatalogError('catalogInvalid')
  return { tag: release.tag, assets: release.assets, entries: parsed.data.themes }
}

// ---------------------------------------------------------------------------
// Versions
// ---------------------------------------------------------------------------

export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const [core, pre] = v.split(/-(.*)/s)
    return { nums: core.split('.').map(Number), pre: pre ?? null }
  }
  const x = split(a)
  const y = split(b)
  for (let i = 0; i < 3; i++) {
    if (x.nums[i] !== y.nums[i]) return x.nums[i] < y.nums[i] ? -1 : 1
  }
  if (x.pre === y.pre) return 0
  if (x.pre === null) return 1
  if (y.pre === null) return -1
  return x.pre < y.pre ? -1 : 1
}

// ---------------------------------------------------------------------------
// Catalog rows
// ---------------------------------------------------------------------------

type CatalogRow = Awaited<ReturnType<typeof prisma.themeCatalog.findFirstOrThrow>>

export async function catalogDto(row: CatalogRow) {
  const installed = await prisma.installedTheme.findMany({
    where: { catalogId: row.id },
    select: { id: true, version: true, availableVersion: true },
  })
  const byId = new Map(installed.map((t) => [t.id, t]))
  const entries = (row.themes as CatalogEntry[] | null) ?? []
  const shots = await Promise.all(
    entries.map(async (e) => {
      const stored = await storedScreenshotIndexes(row.id, e.id, e.version)
      return stored.map((n) => screenshotInfo(e, n))
    })
  )
  return {
    id: row.id,
    owner: row.owner,
    repo: row.repo,
    // The token itself never leaves the server.
    tokenSet: !!row.token,
    lastCheckedAt: row.lastCheckedAt,
    lastError: row.lastError,
    latestRelease: row.latestRelease,
    themes: entries.map((e, i) => ({
      id: e.id,
      version: e.version,
      name: e.name,
      description: e.description,
      tags: e.tags,
      style: e.style,
      hasDark: e.hasDark,
      ...(e.author ? { author: e.author } : {}),
      installedVersion: byId.get(e.id)?.version ?? null,
      availableVersion: byId.get(e.id)?.availableVersion ?? null,
      screenshots: shots[i],
    })),
  }
}

export async function listCatalogs() {
  const rows = await prisma.themeCatalog.findMany({ orderBy: { createdAt: 'asc' } })
  return Promise.all(rows.map(catalogDto))
}

export async function getCatalogDto(id: string) {
  const row = await prisma.themeCatalog.findUnique({ where: { id } })
  return row ? catalogDto(row) : null
}

// Marks which installed themes of a catalog have a newer version in its
// current catalog.json.
async function syncAvailableVersions(catalogId: string, entries: CatalogEntry[]): Promise<number> {
  const installed = await prisma.installedTheme.findMany({ where: { catalogId } })
  let updates = 0
  for (const theme of installed) {
    const entry = entries.find((e) => e.id === theme.id)
    const available = entry && compareVersions(entry.version, theme.version) > 0 ? entry.version : null
    if (available) updates += 1
    if (available !== theme.availableVersion) {
      await prisma.installedTheme.update({ where: { id: theme.id }, data: { availableVersion: available } })
    }
  }
  return updates
}

function catalogData(loaded: LoadedCatalog) {
  return {
    lastCheckedAt: new Date(),
    lastError: null,
    latestRelease: loaded.tag,
    themes: loaded.entries as unknown as Prisma.InputJsonValue,
  }
}

// Runs in the background (still serialized): requests never wait for
// screenshot downloads and the DTO shows whatever is stored by then.
const syncShots = (catalogId: string, c: { owner: string; repo: string; token: string | null }, l: LoadedCatalog) => {
  void syncCatalogScreenshots(catalogId, l.entries, l.assets, c).catch(() => {})
}

export interface CatalogInput {
  owner: string
  repo: string
  token?: string | null
}

async function assertNotDuplicate(owner: string, repo: string, exceptId?: string): Promise<void> {
  const dup = await prisma.themeCatalog.findFirst({
    where: {
      owner: { equals: owner, mode: 'insensitive' },
      repo: { equals: repo, mode: 'insensitive' },
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  })
  if (dup) throw new ThemeCatalogError('catalogExists')
}

// Fetches the release once (a bad repo or token fails here, saving nothing).
export async function createCatalog(input: CatalogInput) {
  await assertNotDuplicate(input.owner, input.repo)
  const token = input.token || null
  const loaded = await loadCatalog(input.owner, input.repo, token)
  let row
  try {
    row = await prisma.themeCatalog.create({
      data: { owner: input.owner, repo: input.repo, token, ...catalogData(loaded) },
    })
  } catch (err) {
    // A concurrent add of the same repo lost the race for the unique index.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ThemeCatalogError('catalogExists')
    }
    throw err
  }
  syncShots(row.id, row, loaded)
  return catalogDto(row)
}

// Token rules mirror applySecretWriteRules() for credential settings:
// ''/omitted keeps the saved token, null removes it, and pointing the catalog
// at another repo without a new token removes it, so a saved token can never
// follow an edit to a repo the admin didn't give it to.
export function nextCatalogToken(
  current: { owner: string; repo: string; token: string | null },
  next: { owner: string; repo: string },
  tokenInput: string | null | undefined
): string | null {
  if (tokenInput === null) return null
  if (tokenInput) return tokenInput
  const moved =
    current.owner.toLowerCase() !== next.owner.toLowerCase() || current.repo.toLowerCase() !== next.repo.toLowerCase()
  return moved ? null : current.token
}

export async function updateCatalog(id: string, input: Partial<CatalogInput>) {
  const row = await prisma.themeCatalog.findUnique({ where: { id } })
  if (!row) return null
  const owner = input.owner ?? row.owner
  const repo = input.repo ?? row.repo
  const token = nextCatalogToken(row, { owner, repo }, input.token)
  await assertNotDuplicate(owner, repo, id)
  const loaded = await loadCatalog(owner, repo, token)
  let saved
  try {
    saved = await prisma.themeCatalog.update({
      where: { id },
      data: { owner, repo, token, ...catalogData(loaded) },
    })
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw new ThemeCatalogError('catalogExists')
    }
    throw err
  }
  await syncAvailableVersions(id, loaded.entries)
  syncShots(id, saved, loaded)
  return catalogDto(saved)
}

export async function deleteCatalog(id: string): Promise<boolean> {
  const { count } = await prisma.themeCatalog.deleteMany({ where: { id } })
  await removeCatalogScreenshots(id)
  return count > 0
}

// Refetches now. A failure is recorded on the row (an error code, never a
// message) and thrown to the caller.
export async function refreshCatalog(id: string) {
  const row = await prisma.themeCatalog.findUnique({ where: { id } })
  if (!row) return null
  try {
    const loaded = await loadCatalog(row.owner, row.repo, row.token)
    const saved = await prisma.themeCatalog.update({ where: { id }, data: catalogData(loaded) })
    await syncAvailableVersions(id, loaded.entries)
    syncShots(id, row, loaded)
    return catalogDto(saved)
  } catch (err) {
    if (err instanceof ThemeCatalogError) {
      await prisma.themeCatalog.update({ where: { id }, data: { lastCheckedAt: new Date(), lastError: err.code } })
    }
    throw err
  }
}

// Daily job: refreshes every catalog and flags installed themes with a newer
// version. Never installs anything.
export async function runThemeCatalogCheck() {
  void sweepOrphanCatalogScreenshots()
  const catalogs = await prisma.themeCatalog.findMany({ select: { id: true } })
  let failed = 0
  for (const { id } of catalogs) {
    try {
      await refreshCatalog(id)
    } catch {
      failed += 1
    }
  }
  const updates = await prisma.installedTheme.count({ where: { availableVersion: { not: null } } })
  return { checked: catalogs.length, failed, updates }
}

// ---------------------------------------------------------------------------
// Installing
// ---------------------------------------------------------------------------

// Installs, updates and removals are rare admin clicks; serializing them keeps
// two concurrent ones from interleaving file and row writes.
let queue: Promise<unknown> = Promise.resolve()
function serialized<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(fn, fn)
  queue = run.catch(() => {})
  return run
}

const WOFF2_MAGIC = Buffer.from('wOF2')
const isBuiltinId = (id: string) => BUILTIN_THEMES.some((t) => t.id === id)

async function fetchPackage(
  catalog: { owner: string; repo: string; token: string | null },
  loaded: LoadedCatalog,
  entry: CatalogEntry
): Promise<{ pkg: ThemePackage; fonts: Map<string, Buffer> }> {
  const asset = (name: string) => {
    const found = loaded.assets.find((a) => a.name === name)
    if (!found) throw new ThemeCatalogError('themeInvalid')
    return found
  }
  const bytes = await downloadAsset(
    catalog.owner,
    catalog.repo,
    asset(entry.package.asset),
    catalog.token,
    PACKAGE_MAX_BYTES
  )
  if (sha256Hex(bytes) !== entry.package.sha256.toLowerCase()) throw new ThemeCatalogError('themeChecksum')
  let raw: unknown
  try {
    raw = JSON.parse(bytes.toString('utf8'))
  } catch {
    throw new ThemeCatalogError('themeInvalid')
  }
  const parsed = themePackageSchema.safeParse(raw)
  if (!parsed.success) throw new ThemeCatalogError('themeInvalid')
  const pkg = parsed.data
  if (pkg.id !== entry.id || pkg.style !== entry.style || !!pkg.dark !== entry.hasDark) {
    throw new ThemeCatalogError('themeInvalid')
  }
  if (packageContrastFailures(pkg).length > 0) throw new ThemeCatalogError('themeContrast')

  // Fonts declared by the package and listed in the catalog must be the same
  // set; the catalog carries their hashes.
  const declared = (pkg.fonts ?? []).map((f) => f.asset).sort()
  const listed = (entry.fonts ?? []).map((f) => f.asset).sort()
  if (declared.length !== listed.length || declared.some((name, i) => name !== listed[i])) {
    throw new ThemeCatalogError('themeInvalid')
  }
  if (new Set(declared).size !== declared.length) throw new ThemeCatalogError('themeInvalid')
  const fonts = new Map<string, Buffer>()
  for (const font of entry.fonts ?? []) {
    const data = await downloadAsset(catalog.owner, catalog.repo, asset(font.asset), catalog.token, FONT_MAX_BYTES)
    if (sha256Hex(data) !== font.sha256.toLowerCase()) throw new ThemeCatalogError('themeChecksum')
    if (data.length < 4 || !data.subarray(0, 4).equals(WOFF2_MAGIC)) throw new ThemeCatalogError('themeInvalid')
    fonts.set(font.asset, data)
  }
  return { pkg, fonts }
}

// Writes the fonts into a scratch directory, then swaps it into place, so a
// reinstall never leaves a half-written version directory.
async function writeFonts(id: string, version: string, fonts: Map<string, Buffer>): Promise<void> {
  const themeDir = path.join(themesDir, id)
  const finalDir = path.join(themeDir, version)
  const tmpDir = path.join(themeDir, `.tmp-${crypto.randomUUID()}`)
  await fsp.mkdir(tmpDir, { recursive: true })
  try {
    for (const [name, data] of fonts) await fsp.writeFile(path.join(tmpDir, name), data)
    await fsp.rm(finalDir, { recursive: true, force: true })
    await fsp.rename(tmpDir, finalDir)
  } catch (err) {
    await fsp.rm(tmpDir, { recursive: true, force: true })
    throw err
  }
}

async function installFromCatalog(catalogId: string, themeId: string, mode: 'install' | 'update') {
  const catalog = await prisma.themeCatalog.findUnique({ where: { id: catalogId } })
  if (!catalog) return null
  const existing = await prisma.installedTheme.findUnique({ where: { id: themeId } })
  if (mode === 'update' && (!existing || existing.catalogId !== catalogId)) {
    throw new ThemeCatalogError('themeNotInstalled')
  }

  let loaded: LoadedCatalog
  try {
    loaded = await loadCatalog(catalog.owner, catalog.repo, catalog.token)
  } catch (err) {
    if (err instanceof ThemeCatalogError) {
      await prisma.themeCatalog.update({
        where: { id: catalogId },
        data: { lastCheckedAt: new Date(), lastError: err.code },
      })
    }
    throw err
  }
  const entry = loaded.entries.find((e) => e.id === themeId)
  if (!entry) throw new ThemeCatalogError('themeNotInCatalog')
  if (isBuiltinId(entry.id)) throw new ThemeCatalogError('themeIdTaken')
  // An id already installed from another catalog can't be taken over; one
  // whose catalog was removed (catalogId null) can.
  if (existing && existing.catalogId && existing.catalogId !== catalogId) throw new ThemeCatalogError('themeIdTaken')
  // Installing is for themes not installed yet. Re-installing one from the same
  // catalog would silently replace (or downgrade) it, so that is refused: its
  // newer version arrives through Update, and Remove then Install resets it.
  // An orphan (its catalog was removed) can be adopted, but only by a newer
  // version.
  if (mode === 'install' && existing) {
    if (existing.catalogId === catalogId || compareVersions(entry.version, existing.version) <= 0) {
      throw new ThemeCatalogError('themeIdTaken')
    }
  }
  if (mode === 'update' && existing && compareVersions(entry.version, existing.version) <= 0) {
    // Record what we saw, so a stale "update available" goes away.
    await syncAvailableVersions(catalogId, loaded.entries)
    throw new ThemeCatalogError('themeNoUpdate')
  }

  const { pkg, fonts } = await fetchPackage(catalog, loaded, entry)
  await writeFonts(entry.id, entry.version, fonts)
  const data = {
    catalogId,
    version: entry.version,
    manifest: entry as unknown as Prisma.InputJsonValue,
    package: pkg as unknown as Prisma.InputJsonValue,
    availableVersion: null,
  }
  try {
    await prisma.installedTheme.upsert({
      where: { id: entry.id },
      create: { id: entry.id, ...data },
      update: { ...data, revision: { increment: 1 } },
    })
  } catch (err) {
    if (!existing || existing.version !== entry.version) {
      await fsp.rm(path.join(themesDir, entry.id, entry.version), { recursive: true, force: true })
    }
    throw err
  }
  // Older versions' font directories are no longer referenced.
  if (existing && existing.version !== entry.version) {
    await fsp.rm(path.join(themesDir, entry.id, existing.version), { recursive: true, force: true })
  }
  await prisma.themeCatalog.update({ where: { id: catalogId }, data: catalogData(loaded) })
  await syncAvailableVersions(catalogId, loaded.entries)
  syncShots(catalogId, catalog, loaded)
  return prisma.installedTheme.findUniqueOrThrow({ where: { id: entry.id } })
}

export function installTheme(catalogId: string, themeId: string) {
  return serialized(() => installFromCatalog(catalogId, themeId, 'install'))
}

// Installs the catalog's newest version of an installed theme.
export function updateInstalledTheme(themeId: string) {
  return serialized(async () => {
    const existing = await prisma.installedTheme.findUnique({ where: { id: themeId } })
    if (!existing) throw new ThemeCatalogError('themeNotInstalled')
    if (!existing.catalogId) throw new ThemeCatalogError('themeNoUpdate')
    return installFromCatalog(existing.catalogId, themeId, 'update')
  })
}

// Removes an installed theme, its fonts and its id from the offered list;
// a removed default becomes famlin. Members who picked it fall back on
// their own (clients resolve it), their rows are left alone.
export function removeInstalledTheme(themeId: string): Promise<boolean> {
  return serialized(async () => {
    const { count } = await prisma.installedTheme.deleteMany({ where: { id: themeId } })
    if (count === 0) return false
    await fsp.rm(path.join(themesDir, themeId), { recursive: true, force: true })
    const settings = await getAllSettings()
    const patch: { themesOffered?: string[]; themeDefault?: string } = {}
    if (settings.themesOffered.includes(themeId)) {
      patch.themesOffered = settings.themesOffered.filter((id) => id !== themeId)
    }
    if (settings.themeDefault === themeId) patch.themeDefault = DEFAULT_THEME_ID
    if (Object.keys(patch).length) await updateSettings(patch)
    return true
  })
}
