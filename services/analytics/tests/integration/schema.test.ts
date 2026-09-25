import { describe, expect, it } from 'vitest';
import { getTableColumns, getTableName, is, sql, Table } from 'drizzle-orm';
import { db } from '@ott/platform/postgres';
import * as schema from '@analytics/adapters/outbound/store/schema.js';

/**
 * `schema.ts` is hand-written, so it can be wrong — see
 * `services/identity/internal/adapters/outbound/store/schema.ts` for the full
 * reasoning. This compares columns for `analytics.*` and this service's own
 * description of the shared `public.processed_events` table.
 */
const isTable = (value: unknown): value is Table => is(value, Table);
const exported: unknown[] = Object.values(schema);
const tables = exported.filter(isTable);

describe('schema.ts matches the database', () => {
  it('declares at least one table', () => {
    expect(tables.length).toBeGreaterThan(0);
  });

  it('declares exactly the columns the database has, for every table', { timeout: 60_000 }, async () => {
    const rows = await db.execute<{ table_name: string; column_name: string }>(sql`
      select table_name, column_name from information_schema.columns
      where table_schema = ${'analytics'}
         or (table_schema = 'public' and table_name = 'processed_events')
    `);

    const inDatabase = new Map<string, string[]>();
    for (const row of rows) {
      const columns = inDatabase.get(row.table_name) ?? [];
      columns.push(row.column_name);
      inDatabase.set(row.table_name, columns);
    }

    for (const table of tables) {
      const name = getTableName(table);
      const declared = Object.values(getTableColumns(table))
        .map((column) => column.name)
        .sort();
      const actual = (inDatabase.get(name) ?? []).sort();
      expect({ [name]: declared }).toEqual({ [name]: actual });
    }
  });
});
