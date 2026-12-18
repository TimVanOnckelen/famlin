import { FastifyInstance } from 'fastify'
import { prisma } from '../db.js'
import { getAllSettings } from '../services/settings.js'
import { visibleNavLinks } from '../services/navLinks.js'

// Custom navigation links (issue #582, feature `customNavLinks`): the links
// the caller may see, in display order. Managed under /api/admin/nav-links.
export default async function navLinkRoutes(fastify: FastifyInstance) {
  fastify.get('/', { preHandler: [fastify.authenticate] }, async (request) => {
    const { navLinks } = await getAllSettings()
    if (navLinks.length === 0) return { links: [] }
    const memberships = await prisma.groupMember.findMany({
      where: { userId: request.user!.id },
      select: { groupId: true },
    })
    const links = visibleNavLinks(
      navLinks,
      memberships.map((m) => m.groupId)
    )
    // groupIds is admin configuration; members only need what to draw.
    return { links: links.map(({ groupIds: _groupIds, ...link }) => link) }
  })
}
