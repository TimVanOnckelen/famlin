import type { FastifyReply, FastifyRequest } from 'fastify'
import { getT } from '../../i18n/index.js'
import { prisma } from '../../db.js'
import { MediaProviderError } from '../media/types.js'
import { getPersonalImmichServer, personalCredsFor } from './credentials.js'
import { PersonalImmichError } from './errors.js'

// Shared by the personal Immich routes. Like requireAdmin: true means the
// reply was sent and the caller must `return`.

export { PersonalImmichError }

export function requirePersonalImmichSession(request: FastifyRequest, reply: FastifyReply): boolean {
  if (request.authMethod === 'session') return false
  reply.status(403).send({ error: getT(request)('errors.sessionRequired') })
  return true
}

export async function requirePersonalImmichEnabled(request: FastifyRequest, reply: FastifyReply): Promise<boolean> {
  if ((await getPersonalImmichServer()).enabled) return false
  reply.status(403).send({ error: getT(request)('errors.personalImmichDisabled'), code: 'personalImmichDisabled' })
  return true
}

// The caller's own credentials, for browsing and sharing. Throws
// immichNotConnected / immichReconnect.
export async function requirePersonalCreds(userId: string) {
  const row = await prisma.userImmichConnection.findUnique({
    where: { userId },
    select: { disconnectStatus: true },
  })
  if (!row) throw new PersonalImmichError(409, 'immichNotConnected')
  if (row.disconnectStatus) throw new PersonalImmichError(409, 'immichDisconnecting')
  const credentials = await personalCredsFor(userId)
  if (!credentials) throw new PersonalImmichError(409, 'immichReconnect')
  return credentials
}

// The admin-facing errors.immichUnreachable speaks of settings, so members get
// their own wording.
const MESSAGE_KEYS: Record<string, string> = { immichUnreachable: 'personalImmichUnreachable' }

export function sendPersonalImmichError(request: FastifyRequest, reply: FastifyReply, err: unknown): boolean {
  let error: PersonalImmichError
  if (err instanceof PersonalImmichError) error = err
  else if (err instanceof MediaProviderError) {
    error =
      err.code === 'unauthorized'
        ? new PersonalImmichError(409, 'immichReconnect')
        : new PersonalImmichError(502, 'immichUnreachable')
  } else return false
  const message = getT(request)(`errors.${MESSAGE_KEYS[error.code] ?? error.code}`)
  reply.status(error.status).send({ ...error.extra, error: message, code: error.code })
  return true
}
