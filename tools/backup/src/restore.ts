import { createHash } from 'node:crypto';
import { parseManifestKey, type RunRef } from '@backup/naming';
import { safeMessage, type Manifest, type TableEntry } from '@backup/dump';

/**
 * The Sydney side of region DR (D-162): read the newest complete dump from the replica bucket and
 * load it into the standby database, truncate-and-reload, one table per transaction.
 *
 * Pure orchestration over two ports, so the rules are unit-tested without AWS or Postgres:
 * which run is complete, which tables are skipped, what a failure costs, and what is logged.
 */

/** Read side of the replica bucket. Reads only: a restore cannot change a backup. */
export interface RestoreStore {
  /** Keys under `prefix`, in any order. */
  list(prefix: string): Promise<string[]>;
  exists(key: string): Promise<boolean>;
  get(key: string): Promise<Buffer>;
}

/** The standby database. Every method that writes is one transaction that is rolled back on failure. */
export interface RestoreSink {
  serverVersion(): Promise<string>;
  /** Brings the schema to what git says (D-129). Returns the number of migrations applied. */
  migrate(owners: readonly string[]): Promise<number>;
  /**
   * Truncate, load the gzipped COPY text, check the row count against the manifest, commit.
   * Throws (after rollback) on any failure, leaving the table as it was.
   */
  loadTable(table: TableEntry, gzipped: Buffer): Promise<number>;
  setSequence(schema: string, name: string, lastValue: string): Promise<void>;
  close(): Promise<void>;
}

/**
 * Never restored, because the standby keeps its own: the migration ledger says which migrations the
 * standby's schema HAS. Replacing it with the primary's would make the next run re-apply a
 * migration the schema already contains.
 */
export const SKIP_TABLES: readonly string[] = ['public.service_migrations'];

/** `auth.users` first: truncating it cascades to `auth.identities`, which is loaded right after. */
export function loadOrder(tables: readonly TableEntry[]): TableEntry[] {
  const rank = (t: TableEntry): number => (t.schema === 'auth' && t.table === 'users' ? 0 : 1);
  return [...tables]
    .filter((t) => !SKIP_TABLES.includes(`${t.schema}.${t.table}`))
    .sort((a, b) => rank(a) - rank(b) || a.schema.localeCompare(b.schema) || a.table.localeCompare(b.table));
}

export interface PickedRun {
  run: RunRef;
  manifest: Manifest;
}

/**
 * The newest daily run whose manifest AND every table object are in the replica. Replication does
 * not order objects: the manifest, written last, can arrive before a table, so the newest manifest
 * is not necessarily a restorable run. Looks back at most `lookback` runs.
 */
export async function pickRun(
  store: RestoreStore,
  target: string,
  lookback = 3,
): Promise<PickedRun | undefined> {
  const keys = await store.list(`daily/${target}/`);
  const runs = keys
    .map(parseManifestKey)
    .filter((r): r is RunRef => r !== undefined && r.target === target)
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, lookback);
  for (const run of runs) {
    const manifest = JSON.parse(
      (await store.get(`daily/${target}/${run.stamp}/manifest.json`)).toString('utf8'),
    ) as Manifest;
    const present = await Promise.all(manifest.tables.map((t) => store.exists(t.key)));
    if (present.every(Boolean)) return { run, manifest };
  }
  return undefined;
}

export interface TableFailure {
  table: string;
  error: string;
}

export interface RestoreResult {
  target: string;
  ok: boolean;
  /** Stamp of the dump that was restored; the data is as old as `dumpFinishedAt`. */
  stamp?: string;
  dumpFinishedAt?: string;
  migrationsApplied: number;
  tablesLoaded: number;
  tablesFailed: TableFailure[];
  tablesSkipped: string[];
  rows: number;
  /** Rows per table that loaded: the manifest this run writes to the log. */
  counts: Record<string, number>;
  ms: number;
  error?: string;
}

export interface RestoreOptions {
  /** Epoch ms after which no new table is started. */
  deadline: number;
  now?: () => number;
}

/** Postgres errors name the row in `detail`/`where`; keep the SQLSTATE and the message up to its first colon. */
export function tableError(err: unknown): string {
  const code = (err as { code?: unknown } | null)?.code;
  const head = safeMessage(err).split(':').slice(0, 2).join(':');
  return typeof code === 'string' ? `${code} ${head}`.slice(0, 200) : head.slice(0, 200);
}

/**
 * One target. A table that cannot be written (a column the standby's schema lacks, a privilege the
 * free Supabase role does not have) is rolled back, recorded and skipped: the rest still load, so
 * one table never costs the day's copy of all the others. `ok` is false if any table failed.
 */
export async function restoreTarget(
  target: string,
  owners: readonly string[],
  store: RestoreStore,
  sink: RestoreSink,
  opts: RestoreOptions,
): Promise<RestoreResult> {
  const now = opts.now ?? Date.now;
  const started = now();
  const result: RestoreResult = {
    target,
    ok: false,
    migrationsApplied: 0,
    tablesLoaded: 0,
    tablesFailed: [],
    tablesSkipped: [...SKIP_TABLES],
    rows: 0,
    counts: {},
    ms: 0,
  };
  try {
    const picked = await pickRun(store, target);
    if (!picked) throw new Error('no complete dump of this target in the replica bucket');
    const { run, manifest } = picked;
    result.stamp = run.stamp;
    result.dumpFinishedAt = manifest.finishedAt;

    result.migrationsApplied = await sink.migrate(owners);

    for (const table of loadOrder(manifest.tables)) {
      const name = `${table.schema}.${table.table}`;
      if (now() > opts.deadline) {
        result.tablesFailed.push({ table: name, error: 'time budget exhausted' });
        continue;
      }
      try {
        const body = await store.get(table.key);
        if (createHash('sha256').update(body).digest('hex') !== table.sha256) {
          throw new Error('sha256 differs from the manifest');
        }
        const rows = await sink.loadTable(table, body);
        result.counts[name] = rows;
        result.rows += rows;
        result.tablesLoaded += 1;
      } catch (err) {
        result.tablesFailed.push({ table: name, error: tableError(err) });
      }
    }

    // A sequence whose table failed still moves forward: a value behind the data is the worse error.
    for (const s of manifest.sequences) {
      if (s.lastValue === null) continue;
      try {
        await sink.setSequence(s.schema, s.name, s.lastValue);
      } catch (err) {
        result.tablesFailed.push({ table: `sequence ${s.schema}.${s.name}`, error: tableError(err) });
      }
    }
    result.ok = result.tablesFailed.length === 0;
  } catch (err) {
    result.error = safeMessage(err);
  } finally {
    await sink.close().catch(() => undefined);
    result.ms = now() - started;
  }
  return result;
}

/** One plain JSON log line per target. No `_aws` block: a custom metric is $0.30 a month (D-162: $0 idle). */
export function restoreLine(r: RestoreResult): string {
  return JSON.stringify({
    event: 'RestoreResult',
    target: r.target,
    ok: r.ok,
    stamp: r.stamp,
    dumpFinishedAt: r.dumpFinishedAt,
    migrationsApplied: r.migrationsApplied,
    tablesLoaded: r.tablesLoaded,
    tablesFailed: r.tablesFailed,
    tablesSkipped: r.tablesSkipped,
    rows: r.rows,
    ms: r.ms,
    counts: r.counts,
    ...(r.error ? { error: r.error } : {}),
  });
}
