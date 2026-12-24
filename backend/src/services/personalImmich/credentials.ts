import type { UserImmichConnection } from '@prisma/client'
import { prisma } from '../../db.js'
import { getAllSettings } from '../settings.js'
import { normalizeImmichUrl, type ImmichCreds } from '../media/immich.js'
import { MediaProviderError } from '../media/types.js'
import { decryptPersonalKey } from './crypto.js'

// The admin's switch plus the one server address personal keys may be sent
// to. Independent of the server-level read key, which personal routes never
// use.
export async function getPersonalImmichServer(): Promise<{
  enabled: boolean
  ssoAvailable: boolean
  serverUrl: string
}> {
  const settings = await getAllSettings()
  const serverUrl = normalizeImmichUrl(settings.immichServerUrl)
  const enabled = settings.immichPersonalEnabled && serverUrl !== ''
  return { enabled, ssoAvailable: enabled && settings.immichPersonalSsoEnabled, serverUrl }
}

// THE only place a personal key is decrypted. Null when `userId` has no
// connection, its key was entered for another server address, was dropped by
// a "remove" disconnect, or can't be decrypted. Deliberately independent of
// the admin switch: already shared media keeps working while it's off, so
// callers that browse or share check getPersonalImmichServer().enabled.
export async function personalCredsFor(
  userId: string
): Promise<{ creds: ImmichCreds; connection: UserImmichConnection } | null> {
  const [connection, { serverUrl }] = await Promise.all([
    prisma.userImmichConnection.findUnique({ where: { userId } }),
    getPersonalImmichServer(),
  ])
  if (!connection?.encryptedApiKey || !serverUrl || connection.serverUrl !== serverUrl) return null
  const apiKey = decryptPersonalKey(connection.encryptedApiKey, userId)
  return apiKey ? { creds: { serverUrl, apiKey }, connection } : null
}

// Runs one Immich call with a personal key and keeps the connection's
// lastError in step with it, so the member sees "reconnect" once Immich
// rejects the key, and it clears by itself when the key works again. The
// write is conditional on the key that was used, so a slow failure can't
// flag a key that was replaced meanwhile.
export async function withPersonalCreds<T>(
  { creds, connection }: { creds: ImmichCreds; connection: UserImmichConnection },
  work: (creds: ImmichCreds) => Promise<T>
): Promise<T> {
  const record = (lastError: string | null) =>
    connection.lastError === lastError
      ? undefined
      : prisma.userImmichConnection.updateMany({
          where: { id: connection.id, encryptedApiKey: connection.encryptedApiKey },
          data: { lastError },
        })
  try {
    const result = await work(creds)
    await record(null)
    return result
  } catch (err) {
    if (err instanceof MediaProviderError && err.code === 'unauthorized') await record('unauthorized')
    throw err
  }
}
