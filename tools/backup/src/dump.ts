import { createHash } from 'node:crypto';
import { Transform, Writable, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';
import { manifestKey, runPrefix, stampOf, tableKey, tiersFor, type Tier } from '@backup/naming';
import type { SequenceState, TableRef } from '@backup/selection';

/** A consistent, read-only view of one database. The adapter opens it in one snapshot transaction. */
export interface DumpSource {
  serverVersion(): Promise<string>;
  /** Already filtered to the target's `include`. */
  tables(): Promise<TableRef[]>;
  sequences(): Promise<SequenceState[]>;
  /** `COPY … TO STDOUT` in text format: one line per row, newlines inside values escaped. */
  copyOut(table: TableRef): Promise<Readable>;
  close(): Promise<void>;
}

export interface BackupStore {
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Server-side copy inside the bucket. */
  copy(fromKey: string, toKey: string): Promise<void>;
}

export interface TableEntry {
  schema: string;
  table: string;
  columns: string[];
  /** Rows written — newline count of the COPY text stream; the restore drill compares count(*) to it. */
  rows: number;
  /** Compressed size, as stored. */
  bytes: number;
  rawBytes: number;
  sha256: string;
  /** Key of the daily copy; a weekly copy swaps the tier segment. */
  key: string;
}

export interface Manifest {
  version: 1;
  target: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  serverVersion: string;
  tables: TableEntry[];
  sequences: SequenceState[];
  totalRows: number;
  totalBytes: number;
}

export interface TargetResult {
  target: string;
  ok: boolean;
  tiers: Tier[];
  tables: number;
  rows: number;
  bytes: number;
  ms: number;
  error?: string;
}

export interface DumpOptions {
  /** Refuse to hold more than this many compressed bytes of one table in memory. */
  maxTableBytes: number;
  /** Epoch ms after which no new table is started; the run fails instead of being killed by Lambda mid-write. */
  deadline: number;
  now: () => Date;
}

export const DEFAULT_MAX_TABLE_BYTES = 200 * 1024 * 1024;

/** Gzips a COPY stream into memory, counting rows (newlines) and hashing the compressed bytes. */
export async function gzipCopy(
  src: Readable,
  maxBytes: number,
): Promise<{ body: Buffer; rows: number; rawBytes: number; sha256: string }> {
  let rows = 0;
  let rawBytes = 0;
  const counter = new Transform({
    transform(chunk: Buffer, _enc, cb) {
      rawBytes += chunk.length;
      for (const byte of chunk) if (byte === 0x0a) rows += 1;
      cb(null, chunk);
    },
  });
  const chunks: Buffer[] = [];
  let size = 0;
  const hash = createHash('sha256');
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      size += chunk.length;
      if (size > maxBytes) {
        cb(
          new Error(
            `table exceeds ${maxBytes} compressed bytes; switch to streaming upload (docs/ops/backup-restore.md)`,
          ),
        );
        return;
      }
      hash.update(chunk);
      chunks.push(chunk);
      cb();
    },
  });
  await pipeline(src, counter, createGzip({ level: 6 }), sink);
  return { body: Buffer.concat(chunks), rows, rawBytes, sha256: hash.digest('hex') };
}

/** A connection error can echo the URL; nothing leaves this function with one in it. */
export function safeMessage(err: unknown): string {
  const text = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
  return text.replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '<url>').slice(0, 300);
}

/**
 * Dumps one database: every table to its own gzip object, then the manifest last. A run that
 * throws before the manifest leaves orphan objects the lifecycle rule expires and no backup
 * for the freshness alarm to count.
 */
export async function dumpTarget(
  target: string,
  source: DumpSource,
  store: BackupStore,
  opts: DumpOptions,
): Promise<TargetResult> {
  const started = opts.now();
  const stamp = stampOf(started);
  const tiers = tiersFor(started);
  const daily = runPrefix('daily', target, stamp);
  try {
    const serverVersion = await source.serverVersion();
    const tables = await source.tables();
    const sequences = await source.sequences();
    const entries: TableEntry[] = [];

    for (const t of tables) {
      if (Date.now() > opts.deadline) throw new Error('time budget exhausted before every table was dumped');
      const { body, rows, rawBytes, sha256 } = await gzipCopy(await source.copyOut(t), opts.maxTableBytes);
      const key = tableKey(daily, t.schema, t.table);
      await store.put(key, body, 'application/gzip');
      entries.push({
        schema: t.schema,
        table: t.table,
        columns: t.columns,
        rows,
        bytes: body.length,
        rawBytes,
        sha256,
        key,
      });
    }

    const finished = opts.now();
    const manifest: Manifest = {
      version: 1,
      target,
      startedAt: started.toISOString(),
      finishedAt: finished.toISOString(),
      durationMs: finished.getTime() - started.getTime(),
      serverVersion,
      tables: entries,
      sequences,
      totalRows: entries.reduce((n, e) => n + e.rows, 0),
      totalBytes: entries.reduce((n, e) => n + e.bytes, 0),
    };
    const manifestBody = Buffer.from(JSON.stringify(manifest, null, 2));
    await store.put(manifestKey(daily), manifestBody, 'application/json');

    // The weekly copy is made inside the bucket: the database is read once a day, not twice.
    if (tiers.includes('weekly')) {
      const weekly = runPrefix('weekly', target, stamp);
      for (const e of entries) await store.copy(e.key, tableKey(weekly, e.schema, e.table));
      await store.copy(manifestKey(daily), manifestKey(weekly));
    }

    return {
      target,
      ok: true,
      tiers,
      tables: entries.length,
      rows: manifest.totalRows,
      bytes: manifest.totalBytes,
      ms: manifest.durationMs,
    };
  } catch (err) {
    return {
      target,
      ok: false,
      tiers,
      tables: 0,
      rows: 0,
      bytes: 0,
      ms: opts.now().getTime() - started.getTime(),
      error: safeMessage(err),
    };
  } finally {
    await source.close().catch(() => undefined);
  }
}

/** CloudWatch Embedded Metric Format: one log line becomes metrics, with no SDK call or IAM grant. */
export function metricLine(r: TargetResult): string {
  return JSON.stringify({
    _aws: {
      Timestamp: Date.now(),
      CloudWatchMetrics: [
        {
          Namespace: 'Ott/Backup',
          Dimensions: [['Target']],
          Metrics: [
            { Name: 'BackupSuccess', Unit: 'Count' },
            { Name: 'BackupBytes', Unit: 'Bytes' },
            { Name: 'BackupRows', Unit: 'Count' },
            { Name: 'BackupDurationMs', Unit: 'Milliseconds' },
          ],
        },
      ],
    },
    Target: r.target,
    BackupSuccess: r.ok ? 1 : 0,
    BackupBytes: r.bytes,
    BackupRows: r.rows,
    BackupDurationMs: r.ms,
    ok: r.ok,
    tables: r.tables,
    tiers: r.tiers,
    ...(r.error ? { error: r.error } : {}),
  });
}
