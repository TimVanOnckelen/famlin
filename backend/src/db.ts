import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { config } from './config.js'

// Prisma 7 removed `url` from the schema's datasource block: the CLI reads
// the connection string from prisma.config.ts, and the client takes it via a
// driver adapter instead of resolving env("DATABASE_URL") itself.
// A request that can't get a connection fails after this long instead of
// hanging forever (pg's default is to wait without limit).
const CONNECTION_TIMEOUT_MS = 30_000
const log: ('query' | 'error' | 'warn')[] =
  process.env.NODE_ENV === 'development' ? ['query', 'error', 'warn'] : ['error']

function createClient(max: number) {
  const adapter = new PrismaPg({
    connectionString: config.DATABASE_URL,
    max,
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
  })
  return new PrismaClient({ adapter, log })
}

export const prisma = createClient(config.DB_POOL_MAX)

// Storage locks (services/storage/locks.ts) keep a transaction, and so a
// connection, open for the whole of a file write or conversion: minutes for
// a large video on slow or remote storage. Taken from the API's pool, a
// handful of concurrent uploads would leave no connection for anything else
// and the whole API would appear hung. They get their own pool instead, so
// the worst a burst of uploads can do is make other uploads wait.
export const storagePrisma = createClient(config.DB_STORAGE_POOL_MAX)
