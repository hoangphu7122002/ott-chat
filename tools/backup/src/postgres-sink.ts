import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGunzip } from 'node:zlib';
import postgres from 'postgres';
import type { TableEntry } from '@backup/dump';
import { sslFor, toSessionPort } from '@backup/postgres-source';
import type { RestoreSink } from '@backup/restore';
import { quoteIdent } from '@backup/selection';

/** What `scripts/service-migrate.sh` knows per owner; the baseline is recorded, not run, if the schema is already there. */
const SENTINELS: Readonly<Record<string, string>> = {
  platform: "to_regclass('public.processed_events') is not null",
  identity: "to_regnamespace('identity') is not null",
  notification: "to_regnamespace('notification') is not null",
  chat: "to_regnamespace('chat') is not null",
  analytics: "to_regnamespace('analytics') is not null",
  ai: "to_regnamespace('ai') is not null",
};

const MIGRATION_NAME = /^(\d{14})_([a-z]+)_[a-z0-9_]+\.sql$/;

/** The same ledger `service-migrate.sh` keeps: `public.service_migrations (service, version)`. */
const LEDGER_SQL = `
create table if not exists public.service_migrations (
  service    text        not null,
  version    text        not null,
  applied_at timestamptz not null default now(),
  primary key (service, version)
)`;

export function copyInSql(t: Pick<TableEntry, 'schema' | 'table' | 'columns'>): string {
  const cols = t.columns.map(quoteIdent).join(', ');
  return `copy ${quoteIdent(t.schema)}.${quoteIdent(t.table)} (${cols}) from stdin`;
}

/**
 * `auth.*` tables are Supabase's: truncating `auth.users` has to cascade to what points at it
 * (sessions, refresh tokens, factors), which is exactly what a restore wants: those are rebuilt by
 * signing in. Our own schemas have no foreign keys (D-104), so nothing else needs it.
 */
export function truncateSql(t: Pick<TableEntry, 'schema' | 'table'>): string {
  const cascade = t.schema === 'auth' ? ' cascade' : '';
  return `truncate ${quoteIdent(t.schema)}.${quoteIdent(t.table)}${cascade}`;
}

/**
 * Writes one standby database. One connection, no pooler transaction mode (session port only).
 *
 * Triggers must not fire while loading: the outbox trigger would write a new event for every
 * restored row. `session_replication_role = replica` does that where the role may set it (the
 * Supabase `postgres` role can); where it may not (a Neon project owner), the table's own USER
 * triggers are disabled for the length of the transaction instead, which the table owner may do
 * and which needs no foreign keys to be safe. Neither is a superuser trick: both are what
 * `pg_restore --disable-triggers` is for, and the role is never elevated.
 */
export async function openPostgresSink(databaseUrl: string, migrationsDir: string): Promise<RestoreSink> {
  const url = toSessionPort(databaseUrl);
  const sql = postgres(url, {
    ssl: sslFor(url),
    max: 1,
    prepare: false,
    connect_timeout: 30,
    idle_timeout: 0,
    onnotice: () => undefined,
  });
  const conn = await sql.reserve();

  // Asked of the server, not guessed from the catalogue: a hosted Postgres can allow `SET` to a role
  // that holds neither superuser nor the parameter privilege (Supabase does, through an extension).
  const canReplicaRole = await conn
    .unsafe('begin')
    .then(() => conn.unsafe('set local session_replication_role = replica'))
    .then(() => true)
    .catch(() => false);
  await conn.unsafe('rollback').catch(() => undefined);

  async function rollback(): Promise<void> {
    await conn.unsafe('rollback').catch(() => undefined);
  }

  async function applyOwner(owner: string): Promise<number> {
    const dir = join(migrationsDir, owner);
    const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
    const applied = new Set(
      (
        await conn.unsafe<{ version: string }[]>(
          'select version from public.service_migrations where service = $1',
          [owner],
        )
      ).map((r) => r.version),
    );
    let count = 0;
    for (const name of files) {
      const m = MIGRATION_NAME.exec(name);
      if (!m || m[2] !== owner) throw new Error(`migration name is not <ts>_${owner}_<what>.sql: ${name}`);
      const version = m[1] as string;
      if (applied.has(version)) continue;

      const sentinel = SENTINELS[owner];
      const baselineExists =
        name.endsWith('_baseline.sql') &&
        applied.size === 0 &&
        sentinel !== undefined &&
        (await conn.unsafe<{ t: boolean }[]>(`select (${sentinel}) as t`))[0]?.t === true;

      await conn.unsafe('begin');
      try {
        if (!baselineExists) await conn.unsafe(await readFile(join(dir, name), 'utf8'));
        await conn.unsafe('insert into public.service_migrations (service, version) values ($1, $2)', [
          owner,
          version,
        ]);
        await conn.unsafe('commit');
      } catch (err) {
        await rollback();
        throw err;
      }
      applied.add(version);
      if (!baselineExists) count += 1;
    }
    return count;
  }

  return {
    async serverVersion() {
      const rows = await conn.unsafe<{ v: string }[]>("select current_setting('server_version') as v");
      return rows[0]?.v ?? 'unknown';
    },

    async migrate(owners) {
      await conn.unsafe(LEDGER_SQL);
      let total = 0;
      for (const owner of owners) total += await applyOwner(owner);
      return total;
    },

    async loadTable(table, gzipped) {
      const qualified = `${quoteIdent(table.schema)}.${quoteIdent(table.table)}`;
      await conn.unsafe('begin');
      try {
        if (canReplicaRole) await conn.unsafe('set local session_replication_role = replica');
        else await conn.unsafe(`alter table ${qualified} disable trigger user`);
        await conn.unsafe(truncateSql(table));
        const writable = await conn.unsafe(copyInSql(table)).writable();
        await pipeline(Readable.from([gzipped]), createGunzip(), writable);
        const rows = await conn.unsafe<{ n: string }[]>(`select count(*)::text as n from ${qualified}`);
        const n = Number(rows[0]?.n ?? -1);
        if (n !== table.rows) throw new Error(`row count ${n} differs from the manifest's ${table.rows}`);
        if (!canReplicaRole) await conn.unsafe(`alter table ${qualified} enable trigger user`);
        await conn.unsafe('commit');
        return n;
      } catch (err) {
        await rollback();
        throw err;
      }
    },

    async setSequence(schema, name, lastValue) {
      const qualified = `${quoteIdent(schema)}.${quoteIdent(name)}`;
      await conn.unsafe('select setval($1::regclass, $2::bigint, true)', [qualified, lastValue]);
    },

    async close() {
      try {
        await rollback();
      } finally {
        conn.release();
        await sql.end({ timeout: 5 });
      }
    },
  };
}
