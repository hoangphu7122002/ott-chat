import { describe, expect, it } from 'vitest';
import { getTableColumns, is, Table, sql } from 'drizzle-orm';
import { getTableConfig } from 'drizzle-orm/pg-core';
import { db } from '@ott/platform/postgres';
import * as externalTables from '@chat/adapters/outbound/store/external-tables.js';

/**
 * `external-tables.ts` declares only the columns this service actually reads
 * from a table it does not own — `identity.profiles.display_name`, for every
 * name that reaches the client (T10).
 *
 * Same pattern and same **one-direction** check as analytics' and
 * notification's copies of this file: `schema.test.ts` holds `schema.ts` to an
 * exact match in both directions, which is right for a table chat owns and
 * wrong for one it does not — asserting the complete shape of another service's
 * table is not this service's business. So this only ever asks whether what is
 * declared still exists.
 *
 * The schema comes from `getTableConfig(table).schema` rather than a literal,
 * so a table added here in a third schema is checked against its own.
 */
const isTable = (value: unknown): value is Table => is(value, Table);
const tables = Object.values(externalTables).filter(isTable);

describe('chat: external-tables.ts columns actually exist', () => {
  it('declares at least one table', () => {
    // A filter that silently matched nothing would make the test below pass.
    expect(tables.length).toBeGreaterThan(0);
  });

  it('declares identity.blocks, which the direct-conversation block check reads (D-120)', () => {
    expect(
      tables.map((table) => getTableConfig(table)).map(({ schema, name }) => `${schema}.${name}`),
    ).toContain('identity.blocks');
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
