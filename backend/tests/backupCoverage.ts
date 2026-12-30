// What a Famlin backup deliberately leaves out, shared by
// tests/backup-coverage.test.ts and the round trip in tests/restore.test.ts.
import { prisma } from '../src/db.js'

// Tables a backup deliberately leaves out, and why (keep in step with the
// "Deliberately EXCLUDED" comment in services/export.ts).
export const EXCLUDED_TABLES: Record<string, string> = {
  _prisma_migrations: 'migration history: belongs to the image, not the data',
  ApiToken: 'credential: a revoked token must not come back through a restore',
  CalendarFeedToken: 'credential: a regenerated feed URL must not start working again',
  UserImmichConnection: 'credential: a member connects their own Immich again after a restore',
  PasskeyChallenge: 'operational: a sign-in in progress, gone within minutes',
  Invite: 'credential: a live invite token grants access to the server',
  Webhook: 'credential: the URL and signing secret are secrets',
  WebhookDelivery: 'operational queue/log of a webhook',
  Device: 'operational: the apps re-register on their own',
  PushToken: 'operational: the apps re-register on their own',
  DiagnosticReport: 'short-lived support data, pruned after 30 days',
  Notification: 'delivery history, not family content',
  PushDeliveryLog: 'delivery telemetry, not family content',
  StoryView: 'live-story state; only Highlights are backed up',
  StoryReply: 'private between a viewer and the story author',
  JobStatus: 'operational state, kept across a restore',
  SystemAlert: 'operational state, kept across a restore',
  StorageMigration: 'operational state of a storage driver migration',
  StorageMigrationItem: 'operational state of a storage driver migration',
}

// Columns of a restored table that the archive deliberately does not carry.
export const EXCLUDED_COLUMNS: Record<string, Record<string, string>> = {
  ThemeCatalog: { token: 'GitHub token is a credential, re-entered after a restore' },
  // Setting rows are restored by key; their surrogate id and timestamp aren't data.
  Setting: { id: 'surrogate key', updatedAt: 'set on write' },
  // Story reactions are nested inside their Highlight in the archive.
  StoryReaction: { storyId: 'implied by the Highlight the reaction is nested in' },
}

export async function databaseColumns(): Promise<Map<string, string[]>> {
  const rows = await prisma.$queryRaw<{ table_name: string; column_name: string }[]>`
    SELECT table_name, column_name FROM information_schema.columns
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position
  `
  const tables = new Map<string, string[]>()
  for (const { table_name, column_name } of rows) {
    tables.set(table_name, [...(tables.get(table_name) ?? []), column_name])
  }
  return tables
}

// Parses a Postgres column default into the value Prisma reads back, or
// `undefined` when the default isn't a constant (now(), a sequence...).
function constantDefault(expr: string | null): unknown {
  if (expr === null) return null
  if (expr === 'true' || expr === 'false') return expr === 'true'
  if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr)
  const text = /^'((?:[^']|'')*)'::/.exec(expr)
  if (text) return text[1].replace(/''/g, "'")
  if (/^ARRAY\[\]::/.test(expr) || expr === "'{}'::text[]") return []
  return undefined
}

// Columns whose seeded rows all hold the column's default (or null): the
// round trip can't tell such a column restored from one silently dropped.
// `snapshot` maps table name → the rows read before the export.
export async function unexercisedColumns(
  snapshot: Record<string, Record<string, unknown>[]>,
  omitted: Record<string, string[]> = {}
): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ table_name: string; column_name: string; column_default: string | null }[]>`
    SELECT table_name, column_name, column_default FROM information_schema.columns
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position
  `
  const missing: string[] = []
  for (const { table_name: table, column_name: column, column_default } of rows) {
    const seeded = snapshot[table]
    if (!seeded || EXCLUDED_COLUMNS[table]?.[column] || omitted[table]?.includes(column)) continue
    const fallback = constantDefault(column_default)
    const exercised = seeded.some((row) => {
      const value = row[column]
      if (value === null || value === undefined) return false
      return fallback === undefined || JSON.stringify(value) !== JSON.stringify(fallback)
    })
    if (!exercised) missing.push(`${table}.${column}`)
  }
  return missing
}
