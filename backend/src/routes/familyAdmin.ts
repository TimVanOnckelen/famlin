import type { FastifyInstance, RouteShorthandOptions } from 'fastify'
import { prisma } from '../db.js'
import { requireFamilyAdmin } from '../plugins/auth.js'
import { getPublicOrigin } from '../utils/publicOrigin.js'
import { listPostTypeHandlers } from '../services/postTypes/registry.js'
import {
  ManagementError,
  addCircleMember,
  assertMemberRemovableByFamilyAdmin,
  createCircle,
  createInvite,
  deleteCircle,
  listCircles,
  listInvites,
  removeCircleMember,
  removeGroupMember,
  revokeInvite,
  setMemberRole,
  updateCircle,
  updateGroup,
} from '../services/familyManagement.js'
import {
  adminCreateCircleBodySchema,
  adminDeleteCircleQuerySchema,
  adminUpdateCircleBodySchema,
  adminUpdateGroupBodySchema,
  circleMemberBodySchema,
  createInviteBodySchema,
  groupMemberRoleBodySchema,
} from '../types.js'

// Family-admin management of ONE family (issue #514): the same operations as
// the server-admin routes in routes/admin.ts, through the same service
// (services/familyManagement.ts), but authorized per group and scoped to it.
// Session-only — see requireFamilyAdmin.
export default async function familyAdminRoutes(fastify: FastifyInstance) {
  // Each route authenticates, then authorizes against the :id in its path.
  const onlyFamilyAdmin: RouteShorthandOptions = {
    preHandler: [
      fastify.authenticate,
      async (request, reply) => {
        if (await requireFamilyAdmin(request, reply, (request.params as { id: string }).id)) return reply
      },
    ],
  }

  // RAW stored allowedPostTypes ([] = all), plus every registered id so the
  // client can render its checkboxes.
  async function familySettings(groupId: string) {
    const group = await prisma.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        name: true,
        description: true,
        chitchatEnabled: true,
        storiesEnabled: true,
        allowedPostTypes: true,
      },
    })
    if (!group) throw new ManagementError(404, 'groupNotFound')
    return { ...group, postTypes: listPostTypeHandlers().map((handler) => handler.id) }
  }

  fastify.get('/:id/settings', onlyFamilyAdmin, async (request) => {
    return familySettings((request.params as { id: string }).id)
  })

  fastify.patch('/:id', onlyFamilyAdmin, async (request) => {
    const { id } = request.params as { id: string }
    await updateGroup(id, adminUpdateGroupBodySchema.parse(request.body))
    return familySettings(id)
  })

  fastify.put('/:id/members/:userId/role', onlyFamilyAdmin, async (request) => {
    const { id, userId } = request.params as { id: string; userId: string }
    return setMemberRole(id, userId, groupMemberRoleBodySchema.parse(request.body).role)
  })

  fastify.delete('/:id/members/:userId', onlyFamilyAdmin, async (request) => {
    const { id, userId } = request.params as { id: string; userId: string }
    if (!request.user!.isAdmin) await assertMemberRemovableByFamilyAdmin(id, userId)
    return removeGroupMember(id, userId, request.user!.id)
  })

  fastify.get('/:id/invites', onlyFamilyAdmin, async (request) => {
    return listInvites((request.params as { id: string }).id, getPublicOrigin(request))
  })

  fastify.post('/:id/invites', onlyFamilyAdmin, async (request) => {
    const { id } = request.params as { id: string }
    return createInvite(id, createInviteBodySchema.parse(request.body), request.user!, getPublicOrigin(request))
  })

  fastify.delete('/:id/invites/:inviteId', onlyFamilyAdmin, async (request) => {
    const { id, inviteId } = request.params as { id: string; inviteId: string }
    return revokeInvite(inviteId, id)
  })

  fastify.get('/:id/circles', onlyFamilyAdmin, async (request) => {
    return listCircles((request.params as { id: string }).id)
  })

  fastify.post('/:id/circles', onlyFamilyAdmin, async (request) => {
    const { id } = request.params as { id: string }
    return createCircle(id, adminCreateCircleBodySchema.parse(request.body), request.user!.id)
  })

  fastify.patch('/:id/circles/:circleId', onlyFamilyAdmin, async (request) => {
    const { id, circleId } = request.params as { id: string; circleId: string }
    return updateCircle(circleId, adminUpdateCircleBodySchema.parse(request.body), request.user!.id, id)
  })

  fastify.delete('/:id/circles/:circleId', onlyFamilyAdmin, async (request) => {
    const { id, circleId } = request.params as { id: string; circleId: string }
    const { deleteContent } = adminDeleteCircleQuerySchema.parse(request.query)
    return deleteCircle(circleId, deleteContent, id)
  })

  fastify.post('/:id/circles/:circleId/members', onlyFamilyAdmin, async (request) => {
    const { id, circleId } = request.params as { id: string; circleId: string }
    return addCircleMember(circleId, circleMemberBodySchema.parse(request.body).userId, id)
  })

  fastify.delete('/:id/circles/:circleId/members/:userId', onlyFamilyAdmin, async (request) => {
    const { id, circleId, userId } = request.params as { id: string; circleId: string; userId: string }
    return removeCircleMember(circleId, userId, id)
  })
}
