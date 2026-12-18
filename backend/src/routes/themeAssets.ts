import type { FastifyInstance, FastifyReply } from 'fastify'
import { createReadStream } from 'fs'
import fs from 'fs/promises'
import path from 'path'
import { prisma } from '../db.js'
import { getT } from '../i18n/index.js'
import { themesDir } from '../services/themeCatalogs/index.js'
import {
  renderInstalledThemeCss,
  FONT_ASSET_RE,
  THEME_ID_RE,
  THEME_VERSION_RE,
  themePackageSchema,
} from '../services/themeCatalogs/tokens.js'

// Public assets of installed themes (issue #542, theme catalogs): the
// generated stylesheet and its font files. Public on purpose, like
// /branding/*: the web app links the stylesheet before anyone has signed in.
// Only the CURRENT version of an installed theme is served; its URL carries
// the version, so responses are cached forever and a new version is a new URL.
// A request for another version of an installed theme (a client that cached
// the old URL across an update) is redirected, uncached, to the current one.
// Fonts live in uploads/themes/ for the volume and the export but are 404'd
// under /uploads/themes/ (see app.ts) — this is their only door.

const IMMUTABLE = 'public, max-age=31536000, immutable'

export default async function themeAssetRoutes(fastify: FastifyInstance) {
  const notFound = (request: Parameters<typeof getT>[0], reply: FastifyReply) =>
    reply.status(404).send({ error: getT(request)('errors.notFound') })

  // The installed row for an id plus whether the requested version is current.
  async function lookup(id: string, version: string) {
    if (!THEME_ID_RE.test(id) || !THEME_VERSION_RE.test(version)) return null
    const row = await prisma.installedTheme.findUnique({ where: { id } })
    return row ? { row, current: row.version === version } : null
  }

  const redirect = (reply: FastifyReply, location: string) =>
    reply.header('cache-control', 'no-cache').redirect(location, 302)

  fastify.get('/themes/:id/:version/theme.css', async (request, reply) => {
    const { id, version } = request.params as { id: string; version: string }
    const found = await lookup(id, version)
    if (!found) return notFound(request, reply)
    const { row } = found
    if (!found.current) return redirect(reply, `/themes/${row.id}/${row.version}/theme.css`)
    const parsed = themePackageSchema.safeParse(row.package)
    if (!parsed.success) return notFound(request, reply)
    return reply
      .header('content-type', 'text/css; charset=utf-8')
      .header('cache-control', IMMUTABLE)
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'cross-origin')
      .send(renderInstalledThemeCss(parsed.data, row.version))
  })

  fastify.get('/themes/:id/:version/fonts/:file', async (request, reply) => {
    const { id, version, file } = request.params as { id: string; version: string; file: string }
    if (!FONT_ASSET_RE.test(file)) return notFound(request, reply)
    const found = await lookup(id, version)
    if (!found) return notFound(request, reply)
    const { row } = found
    const parsed = themePackageSchema.safeParse(row.package)
    if (!parsed.success || !(parsed.data.fonts ?? []).some((f) => f.asset === file)) return notFound(request, reply)
    if (!found.current) return redirect(reply, `/themes/${row.id}/${row.version}/fonts/${file}`)
    const filePath = path.join(themesDir, row.id, row.version, file)
    let size: number
    try {
      size = (await fs.stat(filePath)).size
    } catch {
      return notFound(request, reply)
    }
    return reply
      .header('content-type', 'font/woff2')
      .header('content-length', String(size))
      .header('cache-control', IMMUTABLE)
      .header('x-content-type-options', 'nosniff')
      .header('cross-origin-resource-policy', 'cross-origin')
      .send(createReadStream(filePath))
  })
}
