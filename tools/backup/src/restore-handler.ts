import { join } from 'node:path';
import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import { safeMessage } from '@backup/dump';
import { openPostgresSink } from '@backup/postgres-sink';
import {
  restoreLine,
  restoreTarget,
  type RestoreResult,
  type RestoreSink,
  type RestoreStore,
} from '@backup/restore';
import { s3Reader } from '@backup/s3-reader';

/** Time left on the clock at which a run stops starting new tables. */
const SAFETY_MARGIN_MS = 60_000;

/** One standby database: where its URL is (an SSM NAME, never the value) and whose migrations build its schema. */
export interface RestoreTargetConfig {
  name: string;
  param: string;
  owners: string[];
}

export function parseRestoreTargets(json: string | undefined): RestoreTargetConfig[] {
  if (!json) throw new Error('RESTORE_TARGETS is empty');
  const raw: unknown = JSON.parse(json);
  if (!Array.isArray(raw) || raw.length === 0) throw new Error('RESTORE_TARGETS must be a non-empty array');
  return raw.map((entry: unknown) => {
    const t = entry as Partial<RestoreTargetConfig>;
    if (typeof t.name !== 'string' || !/^[a-z0-9-]+$/.test(t.name))
      throw new Error('target name must match [a-z0-9-]+');
    if (typeof t.param !== 'string' || !t.param.startsWith('/'))
      throw new Error(`target ${t.name}: param must be an SSM name`);
    if (!Array.isArray(t.owners) || t.owners.length === 0)
      throw new Error(`target ${t.name}: owners is empty`);
    return { name: t.name, param: t.param, owners: t.owners.map(String) };
  });
}

export interface RestoreDeps {
  resolve: (names: readonly string[]) => Promise<Map<string, string>>;
  store: RestoreStore;
  open: (databaseUrl: string) => Promise<RestoreSink>;
  log: (line: string) => void;
}

/**
 * One target after another, never in parallel: one connection at a time keeps a Neon compute at
 * 0.25 CU for the minutes the load takes, and a failure in one database does not stop the others.
 * The function fails at the end if any target did.
 */
export async function runRestore(
  targets: readonly RestoreTargetConfig[],
  deps: RestoreDeps,
  deadline: number,
): Promise<RestoreResult[]> {
  const urls = await deps.resolve(targets.map((t) => t.param));
  const results: RestoreResult[] = [];
  for (const t of targets) {
    const url = urls.get(t.param);
    let result: RestoreResult;
    if (url === undefined) {
      result = failed(t.name, 'connection string not found in SSM');
    } else {
      try {
        const sink = await deps.open(url);
        result = await restoreTarget(t.name, t.owners, deps.store, sink, { deadline });
      } catch (err) {
        result = failed(t.name, safeMessage(err));
      }
    }
    deps.log(restoreLine(result));
    results.push(result);
  }
  const bad = results.filter((r) => !r.ok).map((r) => r.target);
  if (bad.length > 0) throw new Error(`restore failed: ${bad.join(', ')}`);
  return results;
}

function failed(target: string, error: string): RestoreResult {
  return {
    target,
    ok: false,
    migrationsApplied: 0,
    tablesLoaded: 0,
    tablesFailed: [],
    tablesSkipped: [],
    rows: 0,
    counts: {},
    ms: 0,
    error,
  };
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
  const bucket = process.env.REPLICA_BUCKET;
  const region = process.env.REPLICA_REGION;
  if (!bucket || !region) throw new Error('REPLICA_BUCKET and REPLICA_REGION are required');
  const targets = parseRestoreTargets(process.env.RESTORE_TARGETS);
  const remaining = context?.getRemainingTimeInMillis() ?? 14 * 60_000;
  // The deploy script zips `migrations/<owner>/*.sql` next to index.mjs.
  const migrationsDir = join(process.env.LAMBDA_TASK_ROOT ?? process.cwd(), 'migrations');
  await runRestore(
    targets,
    {
      resolve: resolveFromSsm,
      store: s3Reader(bucket, region),
      open: (url) => openPostgresSink(url, migrationsDir),
      log: (line) => process.stdout.write(`${line}\n`),
    },
    Date.now() + remaining - SAFETY_MARGIN_MS,
  );
};
