import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import {
  DEFAULT_MAX_TABLE_BYTES,
  dumpTarget,
  metricLine,
  safeMessage,
  type BackupStore,
  type DumpSource,
  type TargetResult,
} from '@backup/dump';
import { openPostgresSource } from '@backup/postgres-source';
import { s3Store } from '@backup/s3-store';
import { parseTargets, type Target } from '@backup/selection';

/** Time left on the clock at which a run stops starting new tables, so Lambda never kills a half-written object. */
const SAFETY_MARGIN_MS = 60_000;

export interface BackupDeps {
  resolve: (names: readonly string[]) => Promise<Map<string, string>>;
  store: BackupStore;
  open: (databaseUrl: string, include: readonly string[]) => Promise<DumpSource>;
  log: (line: string) => void;
}

/**
 * Targets run one after another, never in parallel: one connection at a time keeps a Neon Free
 * compute at 0.25 CU for the minutes a dump takes, and a failure in one database does not stop
 * the others from being backed up. The function fails at the end if any target did.
 */
export async function runBackup(
  targets: readonly Target[],
  deps: BackupDeps,
  deadline: number,
  maxTableBytes = DEFAULT_MAX_TABLE_BYTES,
): Promise<TargetResult[]> {
  const urls = await deps.resolve(targets.map((t) => t.param));
  const results: TargetResult[] = [];
  for (const t of targets) {
    const url = urls.get(t.param);
    let result: TargetResult;
    if (url === undefined) {
      result = {
        target: t.name,
        ok: false,
        tiers: [],
        tables: 0,
        rows: 0,
        bytes: 0,
        ms: 0,
        error: 'connection string not found in SSM',
      };
    } else {
      try {
        const source = await deps.open(url, t.include);
        result = await dumpTarget(t.name, source, deps.store, {
          maxTableBytes,
          deadline,
          now: () => new Date(),
        });
      } catch (err) {
        result = {
          target: t.name,
          ok: false,
          tiers: [],
          tables: 0,
          rows: 0,
          bytes: 0,
          ms: 0,
          error: safeMessage(err),
        };
      }
    }
    deps.log(metricLine(result));
    results.push(result);
  }
  const failed = results.filter((r) => !r.ok).map((r) => r.target);
  if (failed.length > 0) throw new Error(`backup failed: ${failed.join(', ')}`);
  return results;
}

const ssm = new SSMClient({});

async function resolveFromSsm(names: readonly string[]): Promise<Map<string, string>> {
  const res = await ssm.send(new GetParametersCommand({ Names: [...names], WithDecryption: true }));
  const out = new Map<string, string>();
  for (const p of res.Parameters ?? []) if (p.Name && p.Value) out.set(p.Name, p.Value);
  return out;
}

export const handler = async (
  _event: unknown,
  context?: { getRemainingTimeInMillis(): number },
): Promise<void> => {
  const bucket = process.env.BACKUP_BUCKET;
  if (!bucket) throw new Error('BACKUP_BUCKET is empty');
  const targets = parseTargets(process.env.BACKUP_TARGETS);
  const remaining = context?.getRemainingTimeInMillis() ?? 14 * 60_000;
  const maxTableBytes = Number(process.env.BACKUP_MAX_TABLE_BYTES) || DEFAULT_MAX_TABLE_BYTES;
  await runBackup(
    targets,
    {
      resolve: resolveFromSsm,
      store: s3Store(bucket),
      open: openPostgresSource,
      // Raw stdout, not console.*: an Embedded Metric Format line must reach CloudWatch as bare JSON.
      log: (line) => process.stdout.write(`${line}\n`),
    },
    Date.now() + remaining - SAFETY_MARGIN_MS,
    maxTableBytes,
  );
};
