import { z } from 'zod'
import dotenv from 'dotenv'
import path from 'path'
import { applyBootstrapEnv, resolveDataDir } from './bootstrapEnv.js'

dotenv.config()

// Zero-config start: derive DATABASE_URL from POSTGRES_* and generate/persist
// JWT_SECRET when unset. Must run before the schema parses the environment.
applyBootstrapEnv()

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.string().default('3000'),
  DATABASE_URL: z.string(),
  JWT_SECRET: z.string().min(32),
  // Only enable when the server sits behind a reverse proxy that itself sets
  // (and overwrites, never merely appends) X-Forwarded-*. With this off,
  // those headers are ignored — otherwise a directly-exposed server would let
  // any client spoof its own origin/host.
  TRUST_PROXY: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  // Demo mode: block all mutating requests (POST/PUT/PATCH/DELETE) except
  // login/session endpoints, so visitors can browse sample data but cannot
  // post, comment, like, upload, or modify anything.
  READ_ONLY: z
    .string()
    .default('false')
    .transform((v) => v === 'true'),
  // Where uploaded photos/videos are stored. Optional — the default is the
  // `uploads` directory next to the running server, which is where the
  // persistent Docker volume mounts, so no deployment needs to set this.
  // It exists so the test harness can point a run at a throwaway directory:
  // scripts/test-in-docker.sh execs into the dev container, whose real
  // uploads volume holds actual family media, and the suite both writes
  // fixtures into this directory and (via GET /api/admin/export) zips all of
  // it. Without an override, a dev instance with a few hundred MB of photos
  // makes the export tests time out and leaves test files behind.
  UPLOADS_DIR: z.string().optional(),
  // Where scheduled backups (services/backup/) write their DB dumps and the
  // uploads mirror. Optional, same reasoning as UPLOADS_DIR: the default is
  // the `backups` directory next to the server, where the famlin-backups
  // volume mounts; the test harness points it at a throwaway directory.
  BACKUPS_DIR: z.string().optional(),
  // Where generated secrets live (secrets/jwt_secret). Optional; defaults to
  // `data` next to the server, where the famlin-data volume mounts.
  DATA_DIR: z.string().optional(),
  // Postgres connections the API may hold at once (the driver's own default
  // is 10). Raise it together with Postgres' max_connections for a busy
  // instance; every replica opens its own pools.
  DB_POOL_MAX: z.coerce.number().int().min(2).max(500).default(20),
  // A separate, smaller pool for media storage operations, which hold a
  // connection for as long as a file is being written or converted (see
  // services/storage/locks.ts). Also the number of uploads that can be
  // stored at the same moment; more wait their turn.
  DB_STORAGE_POOL_MAX: z.coerce.number().int().min(2).max(100).default(8),
})

export const config = envSchema.parse(process.env)

// Resolved once, at import time — every module that touches the uploads
// directory must use this rather than recomputing it from process.cwd(), so
// an override applies everywhere (the upload route, the static file hook,
// cross-post asset copies, and the admin export) or nowhere.
export const uploadsDir = path.resolve(config.UPLOADS_DIR ?? path.join(process.cwd(), 'uploads'))

// Same contract as uploadsDir: resolve once, import everywhere.
export const backupsDir = path.resolve(config.BACKUPS_DIR ?? path.join(process.cwd(), 'backups'))

// Same contract as uploadsDir. Local disk only, never S3: it holds secrets.
export const dataDir = resolveDataDir(process.env)
