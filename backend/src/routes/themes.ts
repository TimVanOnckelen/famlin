import { FastifyInstance } from 'fastify'
import { getRegistry, getThemeConfig, themeCatalog } from '../services/themes.js'

// Opt-in member themes (issue #542): the store's list. Choosing one is
// PATCH /api/auth/me { uiTheme }; the admin's side is /api/admin/themes.
// Installed (catalog) themes carry their mobile `tokens` here.
export default async function themeRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: [fastify.authenticate] }, async () => {
    const registry = await getRegistry(true)
    return themeCatalog(await getThemeConfig(registry), registry)
  })
}
