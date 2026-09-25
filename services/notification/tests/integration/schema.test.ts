import { describe, expect, it } from 'vitest';
import { getTableColumns, getTableName, is, sql, Table } from 'drizzle-orm';
import { db } from '@ott/platform/postgres';
import * as schema from '@notification/adapters/outbound/store/schema.js';

/**
 * Same check as identity's and chat's `tests/integration/schema.test.ts`:
 * `schema.ts` is hand-written, so it can be wrong, and this compares it
 * against the live database rather than trusting it.
 *
 * Scoped to `schema.ts` only — `external-tables.ts` declares columns on
 * tables this service does not own (`chat.conversation_members`,
 * `public.processed_events`), and holding those to an *exact* match would
 * be asserting a complete shape this service has no business asserting.
 * `external-tables.test.ts` checks those instead, one direction only.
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
      where table_schema = ${'notification'}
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
