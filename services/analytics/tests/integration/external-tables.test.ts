import { describe, expect, it } from 'vitest';
import { getTableColumns, getTableName, is, sql, Table } from 'drizzle-orm';
import { db } from '@ott/platform/postgres';
import * as externalTables from '@analytics/adapters/outbound/store/external-tables.js';

/**
 * `external-tables.ts` declares only the columns `topGroups` (FR-6.4) actually
 * reads from `chat.conversations`, a table analytics does not own. Same
 * pattern and same one-direction check as
 * `services/notification/internal/adapters/outbound/store/external-tables.ts`
 * — asserting the *complete* shape of another service's table is not this
 * service's business.
 */
const isTable = (value: unknown): value is Table => is(value, Table);
const tables = Object.values(externalTables).filter(isTable);

describe('external-tables.ts columns actually exist', () => {
  it('declares at least one table', () => {
    expect(tables.length).toBeGreaterThan(0);
  });

  it('every declared column exists on the real table, in its real schema', { timeout: 60_000 }, async () => {
    for (const table of tables) {
      const name = getTableName(table);
      const declared = Object.values(getTableColumns(table)).map((column) => column.name);

      const rows = await db.execute<{ column_name: string }>(sql`
        select column_name from information_schema.columns
        where table_schema = 'chat' and table_name = ${name}
      `);
      const actual = new Set(rows.map((row) => row.column_name));

      for (const column of declared) {
        expect(actual.has(column), `${name}.${column} not found in the database`).toBe(true);
      }
    }
  });
});
