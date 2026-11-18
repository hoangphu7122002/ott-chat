import type { Readable } from 'node:stream';
import postgres from 'postgres';
import type { DumpSource } from '@backup/dump';
import {
  copyOutSql,
  selectSequences,
  selectTables,
  type SequenceState,
  type TableRef,
} from '@backup/selection';

/**
 * Supabase's 6543 is the transaction-mode pooler; a snapshot transaction streaming COPY
 * wants a session. Only the port changes; credentials are untouched.
 */
export function toSessionPort(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  if (url.port === '6543') url.port = '5432';
  return url.toString();
}

/** A local database (docker, supabase start) has no TLS; every cloud one requires it. */
export function sslFor(databaseUrl: string): 'require' | false {
  const host = new URL(databaseUrl).hostname;
  return host === 'localhost' || host === '127.0.0.1' ? false : 'require';
}

/**
 * postgres.js pauses the socket when `push()` returns false and resumes it from `_read()`. When
 * the last CopyData chunk is the one that tripped the pause, the stream ends before `_read()` is
 * called again, the socket stays paused, and the CommandComplete/ReadyForQuery that follow are
 * never read: the NEXT query on the connection waits forever (seen on tables over ~16 KB, flaky).
 * Never reporting "full" means it never pauses. The cost is that the stream's buffer is not
 * bounded by the consumer; the consumer here (gzip into a size-capped buffer) is faster than the
 * network, and `maxTableBytes` bounds what is kept.
 */
function withoutBackpressure(stream: Readable): Readable {
  const push = stream.push.bind(stream);
  stream.push = (chunk: unknown, encoding?: BufferEncoding): boolean => {
    push(chunk, encoding);
    return true;
  };
  return stream;
}

interface TableRow {
  schema: string;
  table: string;
  columns: string[];
}

/**
 * One connection, one `repeatable read, read only` transaction: every table is dumped from the
 * same snapshot, which is what lets a restore be consistent across tables (pg_dump does the same).
 * Read-only is also the blast radius: this code cannot write to a database it was given.
 */
export async function openPostgresSource(
  databaseUrl: string,
  include: readonly string[],
): Promise<DumpSource> {
  const url = toSessionPort(databaseUrl);
  const sql = postgres(url, {
    ssl: sslFor(url),
    max: 1,
    prepare: false,
    connect_timeout: 20,
    idle_timeout: 0,
  });
  const conn = await sql.reserve();
  await conn.unsafe('begin isolation level repeatable read read only');

  return {
    async serverVersion() {
      const rows = await conn.unsafe<{ v: string }[]>("select current_setting('server_version') as v");
      return rows[0]?.v ?? 'unknown';
    },

    async tables() {
      const rows = await conn.unsafe<TableRow[]>(`
        select n.nspname as schema, c.relname as "table", array_agg(a.attname::text order by a.attnum) as columns
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
          join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
         where c.relkind in ('r', 'p') and not c.relispartition
           and n.nspname not in ('pg_catalog', 'information_schema', 'pg_toast')
         group by 1, 2
         order by 1, 2`);
      const all: TableRef[] = rows.map((r) => ({ schema: r.schema, table: r.table, columns: r.columns }));
      return selectTables(all, include);
    },

    async sequences() {
      const rows = await conn.unsafe<{ schema: string; name: string; last: string | null }[]>(
        `select schemaname as schema, sequencename as name, last_value::text as last from pg_sequences order by 1, 2`,
      );
      const all: SequenceState[] = rows.map((r) => ({ schema: r.schema, name: r.name, lastValue: r.last }));
      return selectSequences(all, include);
    },

    async copyOut(table) {
      const stream = (await conn.unsafe(copyOutSql(table)).readable()) as Readable;
      return withoutBackpressure(stream);
    },

    async close() {
      try {
        await conn.unsafe('rollback');
      } finally {
        conn.release();
        await sql.end({ timeout: 5 });
      }
    },
  };
}
