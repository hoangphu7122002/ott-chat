import { describe, expect, it } from 'vitest';
import { getTableColumns, getTableName, is, sql, Table } from 'drizzle-orm';
import { db } from './support.js';
import * as schema from '@chat/adapters/outbound/store/schema.js';

/**
 * `schema.ts` is hand-written, so it can be wrong.
 *
 * It used to be generated, on the theory that generated types cannot drift from
 * the database. They drifted anyway — for hours, describing foreign keys and
 * CHECK constraints that D-104 and D-105 had already removed — because nothing
 * ran the generator. The guarantee was never in the generation; it was in
 * something checking. So this is that something, and it is smaller than the
 * generator was.
 *
 * It compares **columns**, which is all Drizzle needs to build a query and all a
 * wrong file can break. Indexes and constraints are the migration's business:
 * listing them here would put the migration's truth in two places, which is the
 * mistake this file exists to catch.
 */
// `is()` rather than a duck-type check: the module also exports the pgSchema
// object itself, which has enough of a table's shape to pass a loose test and
// then throw inside getTableConfig.
//
// `Table` and its helpers from `drizzle-orm` rather than `PgTable` and
// `getTableConfig` from `pg-core`: the pg-core types are generic over the exact
// column set, and `exactOptionalPropertyTypes` refuses to widen a concrete one
// back to `PgTable<TableConfig>`. These accept any table and ask it its name.
const isTable = (value: unknown): value is Table => is(value, Table);

// Widened to `unknown[]` first, on purpose: `filter`'s narrowing overload only
// applies when the predicate's type is a subtype of the array's, and `Table` is
// not a subtype of the module's export union. This gets the narrowing without a
// cast — a cast here would silence exactly the mismatch this file exists to find.
const exported: unknown[] = Object.values(schema);

const tables = exported.filter(isTable);

describe('schema.ts matches the database', () => {
  it('declares at least one table', () => {
    // A filter that silently matched nothing would make the test below pass.
    expect(tables.length).toBeGreaterThan(0);
  });

  // Sixty seconds: chat's own database is small, but the first query on a cold
  // connection can still be slow under parallel suites.
  it('declares exactly the columns the database has, for every table', { timeout: 60_000 }, async () => {
    // One query for the whole schema rather than one per table.
    const rows = await db.execute<{ table_name: string; column_name: string }>(sql`
      select table_name, column_name from information_schema.columns
      where table_schema = ${'chat'}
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

      // Both directions on purpose. A missing column breaks a query today; an
      // extra one means a migration added something nothing reads, which is
      // worth knowing before someone assumes it is populated.
      expect({ [name]: declared }).toEqual({ [name]: actual });
    }
  });

  it('chat owns users, blocks and the outbox in its own database (D-129, D-130)', async () => {
    const rows = await db.execute<{ table_name: string }>(sql`
      select table_name from information_schema.tables where table_schema = ${'chat'}
    `);
    const present = new Set(rows.map((row) => row.table_name));
    for (const name of ['users', 'blocks', 'outbox']) {
      expect(present.has(name), `chat.${name} is missing from chat's database`).toBe(true);
    }
    // users and blocks are declared in schema.ts; the outbox is written only by
    // the relay's own SQL, so its columns are not described there.
    const declared = tables.map((table) => getTableName(table));
    expect(declared).toEqual(expect.arrayContaining(['users', 'blocks']));
  });
});
