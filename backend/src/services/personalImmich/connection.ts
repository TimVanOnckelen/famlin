import type { Prisma } from '@prisma/client'
import type { PersonalImmichConnection, PersonalImmichTestResult } from './dto.js'
import { prisma } from '../../db.js'
import { MediaProviderError } from '../media/types.js'
import { isUniqueConstraintViolation } from '../../utils/prismaErrors.js'
import { getPersonalImmichServer, personalCredsFor } from './credentials.js'
import { encryptPersonalKey } from './crypto.js'
import { personalImmichRequest } from './library.js'
import { PersonalImmichError } from './errors.js'
import { disconnectSources, removableSources } from './sources.js'

export { deletePersonalConnectionsForOtherServer } from './serverChange.js'

export const PERSONAL_IMMICH_PERMISSIONS = ['user.read', 'asset.read', 'asset.view', 'asset.download', 'album.read']

export async function connectionDto(userId: string): Promise<PersonalImmichConnection> {
  const [{ enabled, ssoAvailable }, row] = await Promise.all([
    getPersonalImmichServer(),
    prisma.userImmichConnection.findUnique({ where: { userId } }),
  ])
  if (!row) {
    return {
      enabled,
      ssoAvailable,
      status: 'disconnected',
      account: null,
      keyPreview: null,
      sharedCount: 0,
      disconnect: null,
    }
  }
  const mode = row.disconnectMode === 'remove' ? 'remove' : 'keep'
  const selected = disconnectSources(row, mode)
  // A share nobody posted yet shows nowhere, so it isn't counted.
  const posted = { upload: { bound: true } }
  const [sharedCount, remaining, failed, usable] = await Promise.all([
    prisma.uploadSource.count({ where: { ...removableSources(row), ...posted } }),
    prisma.uploadSource.count({ where: { ...selected, AND: { OR: [posted, { keepError: { not: null } }] } } }),
    prisma.uploadSource.count({ where: { ...selected, keepError: { not: null } } }),
    personalCredsFor(userId),
  ])
  const status =
    row.disconnectStatus === 'running'
      ? 'disconnecting'
      : row.disconnectStatus === 'failed'
        ? 'disconnectFailed'
        : row.lastError || !usable
          ? 'reconnect'
          : 'connected'
  return {
    enabled,
    ssoAvailable,
    status,
    account: { name: row.immichName, email: row.immichEmail },
    keyPreview: row.keyPreview,
    sharedCount,
    // `remaining` counts everything not dealt with yet, failed ones included.
    disconnect: row.disconnectStatus && row.disconnectMode ? { mode, remaining, failed } : null,
  }
}

type CheckedKey =
  | { ok: true; serverUrl: string; immichUserId: string; account: { name: string; email: string } }
  | Exclude<PersonalImmichTestResult, { ok: true }>

async function checkKey(apiKey: string): Promise<CheckedKey> {
  const { serverUrl } = await getPersonalImmichServer()
  const creds = { serverUrl, apiKey }
  try {
    // Needs no permission, so it tells a bad key from a restricted one.
    const keyRes = await personalImmichRequest('/api-keys/me', creds)
    if (!keyRes.ok) return { ok: false, error: 'unreachable' }
    const { permissions } = (await keyRes.json()) as { permissions?: string[] }
    if (!Array.isArray(permissions)) return { ok: false, error: 'unreachable' }
    const missing = permissions.includes('all')
      ? []
      : PERSONAL_IMMICH_PERMISSIONS.filter((p) => !permissions.includes(p))
    if (missing.length > 0) return { ok: false, error: 'missingPermissions', missing }

    const userRes = await personalImmichRequest('/users/me', creds)
    if (!userRes.ok) return { ok: false, error: 'unreachable' }
    const user = (await userRes.json()) as { id?: string; name?: string | null; email?: string }
    if (!user.id) return { ok: false, error: 'unreachable' }
    return { ok: true, serverUrl, immichUserId: user.id, account: { name: user.name ?? '', email: user.email ?? '' } }
  } catch (err) {
    const unauthorized = err instanceof MediaProviderError && err.code === 'unauthorized'
    return { ok: false, error: unauthorized ? 'unauthorized' : 'unreachable' }
  }
}

export async function testPersonalKey(apiKey: string): Promise<PersonalImmichTestResult> {
  const result = await checkKey(apiKey)
  return result.ok ? { ok: true, account: result.account } : result
}

const CONNECT_ERROR_CODES = {
  unreachable: 'immichUnreachable',
  unauthorized: 'immichUnauthorized',
  missingPermissions: 'immichMissingPermissions',
} as const

export async function connectPersonalImmich(userId: string, apiKey: string): Promise<void> {
  const checked = await checkKey(apiKey)
  if (!checked.ok) {
    throw new PersonalImmichError(
      400,
      CONNECT_ERROR_CODES[checked.error],
      checked.error === 'missingPermissions' ? { missing: checked.missing } : {}
    )
  }
  // The address the key was tested against, never a later one.
  const { serverUrl } = checked
  const data = {
    serverUrl,
    immichUserId: checked.immichUserId,
    immichName: checked.account.name,
    immichEmail: checked.account.email,
    encryptedApiKey: encryptPersonalKey(apiKey, userId),
    keyPreview: apiKey.slice(-4),
    lastError: null,
    // A successful connect cancels a failed disconnect.
    disconnectMode: null,
    disconnectStatus: null,
    disconnectSkip: false,
    disconnectClaimedAt: null,
  }

  await storeConnection(userId, serverUrl, checked.immichUserId, data)
  // Changed while we were busy: the admin's cleanup may have run before our
  // write, so drop the row ourselves.
  if ((await getPersonalImmichServer()).serverUrl !== serverUrl) {
    await prisma.userImmichConnection.deleteMany({ where: { userId, serverUrl } })
    throw new PersonalImmichError(400, 'immichUnreachable')
  }
}

async function storeConnection(
  userId: string,
  serverUrl: string,
  immichUserId: string,
  data: Omit<Prisma.UserImmichConnectionUncheckedCreateInput, 'userId'>
): Promise<void> {
  let existing = await prisma.userImmichConnection.findUnique({ where: { userId } })
  if (!existing) {
    try {
      await prisma.userImmichConnection.create({ data: { userId, ...data } })
      return
    } catch (err) {
      if (!isUniqueConstraintViolation(err)) throw err
      // Connected from elsewhere at the same time: check against that one.
      existing = await prisma.userImmichConnection.findUnique({ where: { userId } })
    }
  }
  if (existing?.disconnectStatus === 'running') throw new PersonalImmichError(409, 'immichDisconnecting')
  if (existing && existing.serverUrl === serverUrl && existing.immichUserId !== immichUserId) {
    throw new PersonalImmichError(409, 'immichAccountMismatch')
  }
  // Conditional, so a disconnect that started meanwhile isn't overwritten.
  const updated = await prisma.userImmichConnection.updateMany({
    where: { userId, OR: [{ disconnectStatus: null }, { disconnectStatus: 'failed' }] },
    data,
  })
  if (updated.count === 0) throw new PersonalImmichError(409, 'immichDisconnecting')
}
