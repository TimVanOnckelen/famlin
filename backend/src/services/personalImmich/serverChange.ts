import { prisma } from '../../db.js'

// A personal key is only ever valid for the server it was entered for, so
// changing or clearing the admin's Immich URL forgets all of them. Kept free
// of other imports: services/settings.ts calls this on every URL write.
export async function deletePersonalConnectionsForOtherServer(serverUrl: string): Promise<void> {
  const current = serverUrl.trim().replace(/\/$/, '')
  await prisma.userImmichConnection.deleteMany(current ? { where: { serverUrl: { not: current } } } : undefined)
}
