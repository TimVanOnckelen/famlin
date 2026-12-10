import type { FastifyInstance, FastifyReply } from 'fastify'
import { createReadStream } from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { z } from 'zod'
import { prisma } from '../db.js'
import { requireAdminSession } from '../plugins/auth.js'
import { getT } from '../i18n/index.js'
import { OWNER_RE, REPO_RE, TOKEN_RE, ThemeCatalogError } from '../services/themeCatalogs/github.js'
import {
  createCatalog,
  deleteCatalog,
  getCatalogDto,
  installTheme,
  listCatalogs,
  refreshCatalog,
  removeInstalledTheme,
  updateCatalog,
  updateInstalledTheme,
} from '../services/themeCatalogs/index.js'
import { screenshotDir, SCREENSHOT_INDEX_RE } from '../services/themeCatalogs/screenshots.js'
import { THEME_ID_RE } from '../services/themeCatalogs/tokens.js'
import { getRegistry } from '../services/themes.js'

// Theme catalogs (issue #542, services/themeCatalogs/), registered from
// inside routes/admin.ts so its authentication hook applies. Every handler is
// signed-in-admin only: a catalog's token is a credential and installing a
// theme changes what every member's app draws, so an admin API token must not
// reach either. The token is write-only: nothing here ever returns it.

const idParams = z.object({ id: z.string().min(1).max(100) })
const themeParams = z.object({ themeId: z.string().regex(THEME_ID_RE) })
const screenshotParams = z.object({
  id: z.string().min(1).max(100),
  themeId: z.string().regex(THEME_ID_RE),
  n: z.string().regex(SCREENSHOT_INDEX_RE),
})
const owner = z.string().regex(OWNER_RE)
const repo = z.string().regex(REPO_RE)
// '' keeps the saved token, null removes it.
const token = z.union([z.string().regex(TOKEN_RE), z.literal(''), z.null()])
const createBody = z.object({ owner, repo, token: token.optional() })
const patchBody = z.object({ owner: owner.optional(), repo: repo.optional(), token: token.optional() })
const installBody = z.object({ catalogId: z.string().min(1).max(100), themeId: z.string().regex(THEME_ID_RE) })

const STATUS: Partial<Record<string, number>> = {
  catalogExists: 409,
  themeIdTaken: 409,
  themeNoUpdate: 409,
  themeNotInstalled: 404,
}

export default async function adminThemeCatalogRoutes(fastify: FastifyInstance) {
  // A catalog/theme error is a translated 4xx with its code; anything else
  // propagates to the global handler (never echo a message).
  function fail(request: Parameters<typeof getT>[0], reply: FastifyReply, err: unknown) {
    if (!(err instanceof ThemeCatalogError)) throw err
    return reply.status(STATUS[err.code] ?? 400).send({ error: getT(request)(`errors.${err.code}`), code: err.code })
  }
  const notFound = (request: Parameters<typeof getT>[0], reply: FastifyReply) =>
    reply.status(404).send({ error: getT(request)('errors.notFound') })

  fastify.get('/theme-catalogs', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    return { items: await listCatalogs() }
  })

  // Author-supplied screenshot (re-encoded WebP) of a catalog theme, for the
  // admin overview only.
  fastify.get('/theme-catalogs/:id/themes/:themeId/screenshots/:n', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const params = screenshotParams.safeParse(request.params)
    if (!params.success) return notFound(request, reply)
    const { id, themeId, n } = params.data
    const row = await prisma.themeCatalog.findUnique({ where: { id }, select: { themes: true } })
    const entry = ((row?.themes as { id: string; version: string }[] | null) ?? []).find((e) => e.id === themeId)
    if (!entry) return notFound(request, reply)
    const file = path.join(screenshotDir(id, themeId, entry.version), `${n}.webp`)
    try {
      await fsp.access(file)
    } catch {
      return notFound(request, reply)
    }
    return reply
      .header('content-type', 'image/webp')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, max-age=300')
      .send(createReadStream(file))
  })

  fastify.post('/theme-catalogs', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const body = createBody.parse(request.body)
    try {
      return reply.status(201).send(await createCatalog(body))
    } catch (err) {
      return fail(request, reply, err)
    }
  })

  fastify.patch('/theme-catalogs/:id', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = idParams.parse(request.params)
    const body = patchBody.parse(request.body)
    try {
      return (await updateCatalog(id, body)) ?? notFound(request, reply)
    } catch (err) {
      return fail(request, reply, err)
    }
  })

  fastify.delete('/theme-catalogs/:id', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = idParams.parse(request.params)
    // Installed themes stay (their catalogId is set to null).
    if (!(await deleteCatalog(id))) return notFound(request, reply)
    return reply.status(204).send()
  })

  fastify.post('/theme-catalogs/:id/refresh', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { id } = idParams.parse(request.params)
    try {
      return (await refreshCatalog(id)) ?? notFound(request, reply)
    } catch (err) {
      return fail(request, reply, err)
    }
  })

  // Installs the catalog's current version of one theme.
  fastify.post('/installed-themes', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const body = installBody.parse(request.body)
    try {
      if (!(await installTheme(body.catalogId, body.themeId))) return notFound(request, reply)
      const installed = (await getRegistry()).find((t) => t.id === body.themeId)
      return reply.status(201).send({ catalog: await getCatalogDto(body.catalogId), theme: installed })
    } catch (err) {
      return fail(request, reply, err)
    }
  })

  fastify.post('/installed-themes/:themeId/update', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { themeId } = themeParams.parse(request.params)
    try {
      const row = await updateInstalledTheme(themeId)
      if (!row) return notFound(request, reply)
      const installed = (await getRegistry()).find((t) => t.id === themeId)
      return { catalog: row.catalogId ? await getCatalogDto(row.catalogId) : null, theme: installed }
    } catch (err) {
      return fail(request, reply, err)
    }
  })

  fastify.delete('/installed-themes/:themeId', async (request, reply) => {
    if (requireAdminSession(request, reply)) return
    const { themeId } = themeParams.parse(request.params)
    if (!(await removeInstalledTheme(themeId))) return notFound(request, reply)
    return reply.status(204).send()
  })
}
