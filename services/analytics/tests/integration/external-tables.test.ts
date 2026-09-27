import { describe, expect, it } from 'vitest';
import { getTableColumns, is, Table, sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { db } from '@ott/platform/postgres';
import * as externalTables from '@analytics/adapters/outbound/store/external-tables.js';

/**
 * `external-tables.ts` declares only the columns this service actually reads
 * from tables it does not own — `chat.conversations` for `topGroups` (FR-6.4)
 * and `identity.profiles` for `registrationsPerDay` (FR-6.6). Same pattern and
 * same one-direction check as
 * `services/notification/internal/adapters/outbound/store/external-tables.ts`:
 * asserting the *complete* shape of another service's table is not this
 * service's business, so this only ever checks that what is declared exists.
 *
 * The schema comes from `getTableConfig(table).schema`, not from a literal.
 * An earlier version of this test hard-coded `table_schema = 'chat'` because
 * there was one table and it was chat's; the second table is in `identity`,
 * and against a hard-coded schema it would have reported every column missing
 * — a failure that says "the database is wrong" about a test that is wrong.
 */
const isTable = (value: unknown): value is Table => is(value, Table);
const tables = Object.values(externalTables).filter(isTable);

describe('external-tables.ts columns actually exist', () => {
  it('declares at least one table', () => {
    expect(tables.length).toBeGreaterThan(0);
  });

  it('every declared column exists on the real table, in its real schema', { timeout: 60_000 }, async () => {
    for (const table of tables) {
      const { name, schema } = getTableConfig(table);
      expect(schema, `${name} is declared without a schema`).toBeDefined();
      const declared = Object.values(getTableColumns(table)).map((column) => column.name);

      const rows = await db.execute<{ column_name: string }>(sql`
        select column_name from information_schema.columns
        where table_schema = ${schema} and table_name = ${name}
      `);
      const actual = new Set(rows.map((row) => row.column_name));

      for (const column of declared) {
        expect(actual.has(column), `${schema}.${name}.${column} not found in the database`).toBe(true);
      }
    }
  });
});
