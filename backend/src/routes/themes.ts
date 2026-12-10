import { FastifyInstance } from 'fastify'
import { createReadStream } from 'fs'
import fsp from 'fs/promises'
import path from 'path'
import { z } from 'zod'
import { authenticateMediaRequest } from '../plugins/auth.js'
import { getT } from '../i18n/index.js'
import { getRegistry, getThemeConfig, themeCatalog } from '../services/themes.js'
import { screenshotDir, SCREENSHOT_INDEX_RE } from '../services/themeCatalogs/screenshots.js'
import { THEME_ID_RE } from '../services/themeCatalogs/tokens.js'

const screenshotParams = z.object({
  id: z.string().regex(THEME_ID_RE),
  n: z.string().regex(SCREENSHOT_INDEX_RE),
})

// Opt-in member themes (issue #542): the store's list. Choosing one is
// PATCH /api/auth/me { uiTheme }; the admin's side is /api/admin/themes.
// Installed (catalog) themes carry their mobile `tokens` and `screenshots` here.
export default async function themeRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: [fastify.authenticate] }, async () => {
    const registry = await getRegistry(true)
    return themeCatalog(await getThemeConfig(registry), registry)
  })

  // An offered installed theme's author screenshot (the stored, re-encoded
  // WebP of the installed version), for the store. No fastify.authenticate:
  // it is loaded as an <img>/<Image> `uri`, so it takes the same dual auth
  // (session or media token) as /uploads/* — see authenticateMediaRequest.
  fastify.get('/:id/screenshots/:n', async (request, reply) => {
    const t = getT(request)
    if (!(await authenticateMediaRequest(request))) return reply.status(401).send({ error: t('errors.unauthorized') })
    const notFound = () => reply.status(404).send({ error: t('errors.notFound') })
    const params = screenshotParams.safeParse(request.params)
    if (!params.success) return notFound()
    const { id, n } = params.data
    const registry = await getRegistry()
    const config = await getThemeConfig(registry)
    const theme = registry.find((x) => x.id === id)
    // Only what the store lists: offered, installed from a catalog that still exists.
    if (!theme || !config.offered.includes(id) || theme.source !== 'catalog' || !theme.catalogId) return notFound()
    const file = path.join(screenshotDir(theme.catalogId, id, theme.packageVersion!), `${n}.webp`)
    try {
      await fsp.access(file)
    } catch {
      return notFound()
    }
    return reply
      .header('content-type', 'image/webp')
      .header('x-content-type-options', 'nosniff')
      .header('cache-control', 'private, max-age=300')
      .send(createReadStream(file))
  })
}
