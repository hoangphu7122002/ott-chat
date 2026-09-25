import { describe, expect, it } from 'vitest';
import { getTableColumns, getTableName, is, sql, Table } from 'drizzle-orm';
import { db } from '@ott/platform/postgres';
import * as schema from '@moderation/adapters/outbound/store/schema.js';

/**
 * Same drift check as `chat`'s and `identity`'s — see their copies for the
 * long version of why. The one difference: `processed_events` lives in
 * `public`, not a `moderation` schema (this service does not have one yet;
 * it owns no business data of its own), so the query below filters
 * `table_schema = 'public'` instead.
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
      where table_schema = ${'public'}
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
