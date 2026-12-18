import { FastifyInstance } from 'fastify'
import { getAllSettings } from '../services/settings.js'
import { resolveMapConfig } from '../services/maps.js'

// Location map configuration (feature `mapSettings`): which tile server and
// place-name service members' devices may contact, or none. Authenticated
// rather than part of the public /server-info, because a custom tile URL
// may carry the tile provider's API key.
export default async function mapRoutes(fastify: FastifyInstance) {
  fastify.get('/config', { preHandler: [fastify.authenticate] }, async () => {
    return resolveMapConfig(await getAllSettings())
  })
}
