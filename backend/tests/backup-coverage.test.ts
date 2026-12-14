// Schema-drift guard for the Famlin backup (services/export.ts) and its
// restore (services/import.ts). tests/restore.test.ts proves a seeded
// instance round-trips; this file proves nothing in the database is outside
// that round trip without a written reason. It reads the real tables and
// columns from Postgres, so a new model or column fails here until it is
// either restored or listed below as deliberately excluded.
import { describe, it, expect } from 'vitest'
import { ARCHIVE_ROW_SCHEMAS } from '../src/services/import.js'
import { EXCLUDED_COLUMNS, EXCLUDED_TABLES, databaseColumns } from './backupCoverage.js'

describe('backup coverage', () => {
  it('restores every table, or excludes it with a reason', async () => {
    const tables = [...(await databaseColumns()).keys()]
    const unaccounted = tables.filter((t) => !(t in ARCHIVE_ROW_SCHEMAS) && !(t in EXCLUDED_TABLES))
    expect(unaccounted, 'add these to export.ts + import.ts, or to EXCLUDED_TABLES').toEqual([])
    // ...and neither list names a table that no longer exists.
    const stale = [...Object.keys(ARCHIVE_ROW_SCHEMAS), ...Object.keys(EXCLUDED_TABLES)].filter(
      (t) => !tables.includes(t)
    )
    expect(stale).toEqual([])
    expect(Object.keys(ARCHIVE_ROW_SCHEMAS).filter((t) => t in EXCLUDED_TABLES)).toEqual([])
  })

  it("accepts every column of a restored table in that table's archive row schema", async () => {
    const tables = await databaseColumns()
    const dropped: string[] = []
    for (const [table, schema] of Object.entries(ARCHIVE_ROW_SCHEMAS)) {
      const accepted = new Set(Object.keys(schema.shape))
      for (const column of tables.get(table) ?? []) {
        if (!accepted.has(column) && !EXCLUDED_COLUMNS[table]?.[column]) dropped.push(`${table}.${column}`)
      }
    }
    expect(dropped, 'these columns would be silently stripped on restore').toEqual([])
  })
})
