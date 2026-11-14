import { describe, expect, it } from 'vitest';
import { getTableColumns, getTableName, sql } from 'drizzle-orm';
import { db } from './support.js';
import * as schema from '@ai/adapters/outbound/store/schema.js';

/**
 * Validates that the hand-written `schema.ts` matches the live Postgres schema `ai` (D-129, ENV-1).
 */
const tables = [schema.usageLedger, schema.usageDaily, schema.consent, schema.resultCache];

describe('schema.ts matches the database', () => {
  it('declares at least one table', () => {
    expect(tables.length).toBeGreaterThan(0);
  });

  it('declares exactly the columns the database has, for every table', { timeout: 60_000 }, async () => {
    const rows = await db.execute<{ table_name: string; column_name: string }>(sql`
      SELECT table_name, column_name FROM information_schema.columns
      WHERE table_schema = 'ai'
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
