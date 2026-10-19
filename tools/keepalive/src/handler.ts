import { GetParametersCommand, SSMClient } from '@aws-sdk/client-ssm';
import postgres from 'postgres';

export interface PingResult {
  target: string;
  ok: boolean;
  ms: number;
}

/**
 * The 6543 pooler is transaction mode; a keepalive wants a plain session
 * connection on 5432. Only the port changes; credentials are untouched.
 */
export function toSessionPort(databaseUrl: string): string {
  const url = new URL(databaseUrl);
  if (url.port === '6543') url.port = '5432';
  return url.toString();
}

/** One JSON line per target. Takes the parameter *name*, never the URL. */
export function formatResult(result: PingResult): string {
  return JSON.stringify({ target: result.target, ok: result.ok, ms: result.ms });
}

export type Connect = (databaseUrl: string) => { run: () => Promise<unknown>; close: () => Promise<void> };

const connectPostgres: Connect = (databaseUrl) => {
  const sql = postgres(toSessionPort(databaseUrl), {
    ssl: 'require',
    connect_timeout: 10,
    max: 1,
    prepare: false,
  });
  return { run: () => sql`select 1`, close: () => sql.end({ timeout: 5 }) };
};

export async function ping(
  target: string,
  databaseUrl: string,
  connect: Connect = connectPostgres,
): Promise<PingResult> {
  const start = Date.now();
  let ok = false;
  try {
    const conn = connect(databaseUrl);
    try {
      await conn.run();
      ok = true;
    } finally {
      await conn.close();
    }
  } catch {
    // The error text can echo the URL; the log line carries only ok=false.
  }
  return { target, ok, ms: Date.now() - start };
}

export async function runKeepalive(
  targets: readonly string[],
  resolve: (names: readonly string[]) => Promise<Map<string, string>>,
  connect: Connect = connectPostgres,
  log: (line: string) => void = (line) => console.warn(line),
): Promise<void> {
  const urls = await resolve(targets);
  const results: PingResult[] = [];
  for (const target of targets) {
    const url = urls.get(target);
    const result = url === undefined ? { target, ok: false, ms: 0 } : await ping(target, url, connect);
    log(formatResult(result));
    results.push(result);
  }
  const failed = results.filter((r) => !r.ok).map((r) => r.target);
  if (failed.length > 0) throw new Error(`keepalive failed: ${failed.join(', ')}`);
}

const ssm = new SSMClient({});

async function resolveFromSsm(names: readonly string[]): Promise<Map<string, string>> {
  const res = await ssm.send(new GetParametersCommand({ Names: [...names], WithDecryption: true }));
  const out = new Map<string, string>();
  for (const p of res.Parameters ?? []) if (p.Name && p.Value) out.set(p.Name, p.Value);
  return out;
}

export const handler = async (): Promise<void> => {
  const targets = (process.env.TARGETS ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (targets.length === 0) throw new Error('TARGETS is empty');
  await runKeepalive(targets, resolveFromSsm);
};
