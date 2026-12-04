import { FastifyInstance } from 'fastify'
import { getThemeConfig, themeCatalog } from '../services/themes.js'

// Opt-in member themes (issue #542): the store's list. Choosing one is
// PATCH /api/auth/me { uiTheme }; the admin's side is /api/admin/themes.
export default async function themeRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: [fastify.authenticate] }, async () => themeCatalog(await getThemeConfig()))
}
