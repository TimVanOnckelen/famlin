import type { Prisma, UserImmichConnection } from '@prisma/client'

// Which of a member's shares a disconnect is about.
type Row = Pick<UserImmichConnection, 'userId' | 'immichUserId' | 'createdAt'>

// "remove" also takes back what an earlier, unfinished "keep" of this same
// connection had copied. What a completed disconnect kept is older than the
// connection and stays.
export const removableSources = (row: Row): Prisma.UploadSourceWhereInput => ({
  ownerId: row.userId,
  immichUserId: row.immichUserId,
  OR: [{ keptAt: null }, { keptAt: { gte: row.createdAt } }],
})

export const disconnectSources = (row: Row, mode: string | null): Prisma.UploadSourceWhereInput =>
  mode === 'remove' ? removableSources(row) : { ownerId: row.userId, immichUserId: row.immichUserId, keptAt: null }
