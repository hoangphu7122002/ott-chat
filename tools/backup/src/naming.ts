/**
 * Pure: where a backup lives, which copies of it are kept, and when one is too old.
 * No I/O, so the retention rules are unit-tested; terraform/modules/backup carries
 * the same numbers as S3 lifecycle rules (a test fails if the two drift).
 *
 * Layout in the bucket:
 *
 *   <tier>/<target>/<stamp>/<schema>.<table>.copy.gz   one object per table
 *   <tier>/<target>/<stamp>/manifest.json              written LAST — a run without one is not a backup
 *
 * `tier` is `daily` (every run) or `weekly` (the Sunday run is copied there too).
 * `stamp` is the UTC start of the run, `20261118T190000Z`, so keys sort by time.
 */

export type Tier = 'daily' | 'weekly';

/** Keep ~14 daily and 8 weekly. Mirrored in terraform/modules/backup/variables.tf. */
export const RETENTION_DAYS: Readonly<Record<Tier, number>> = { daily: 14, weekly: 56 };

/** A backup older than this is "missing": one run a day plus two hours of grace. */
export const STALE_AFTER_HOURS = 26;

const pad = (n: number, width = 2): string => String(n).padStart(width, '0');

/** `20261118T190000Z` — UTC, second resolution, lexicographically sortable. */
export function stampOf(now: Date): string {
  return (
    `${pad(now.getUTCFullYear(), 4)}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}` +
    `T${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}Z`
  );
}

/** Inverse of `stampOf`; undefined when the text is not a stamp. */
export function parseStamp(stamp: string): Date | undefined {
  const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/.exec(stamp);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  const date = new Date(Date.UTC(y, mo - 1, d, h, mi, s));
  // Date.UTC rolls month 13 over into next January; only a stamp that reads back as itself is one.
  return stampOf(date) === stamp ? date : undefined;
}

/** Every run is a daily backup; the one that starts on a Sunday (UTC) is also kept as a weekly. */
export function tiersFor(now: Date): Tier[] {
  return now.getUTCDay() === 0 ? ['daily', 'weekly'] : ['daily'];
}

export function runPrefix(tier: Tier, target: string, stamp: string): string {
  return `${tier}/${target}/${stamp}/`;
}

export function tableKey(prefix: string, schema: string, table: string): string {
  return `${prefix}${schema}.${table}.copy.gz`;
}

export function manifestKey(prefix: string): string {
  return `${prefix}manifest.json`;
}

export interface RunRef {
  tier: Tier;
  target: string;
  stamp: string;
  at: Date;
}

/** Reads a manifest key back into the run it names; undefined for any other key. */
export function parseManifestKey(key: string): RunRef | undefined {
  const m = /^(daily|weekly)\/([a-z0-9-]+)\/([0-9T]+Z)\/manifest\.json$/.exec(key);
  if (!m) return undefined;
  const at = parseStamp(m[3] as string);
  if (!at) return undefined;
  return { tier: m[1] as Tier, target: m[2] as string, stamp: m[3] as string, at };
}

/** The newest complete run of `target` among `keys`, or undefined when there is none. */
export function latestRun(keys: readonly string[], target: string, tier?: Tier): RunRef | undefined {
  let best: RunRef | undefined;
  for (const key of keys) {
    const run = parseManifestKey(key);
    if (!run || run.target !== target) continue;
    if (tier !== undefined && run.tier !== tier) continue;
    if (best === undefined || run.at > best.at) best = run;
  }
  return best;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function ageHours(at: Date, now: Date): number {
  return (now.getTime() - at.getTime()) / HOUR_MS;
}

/** True when the newest backup is older than the RPO plus grace — the condition the alarm watches. */
export function isStale(newest: Date | undefined, now: Date, maxHours: number = STALE_AFTER_HOURS): boolean {
  return newest === undefined || ageHours(newest, now) > maxHours;
}

/** The S3 lifecycle rule, as a function: is this run's tier-copy already expired? */
export function isExpired(tier: Tier, at: Date, now: Date): boolean {
  return now.getTime() - at.getTime() >= RETENTION_DAYS[tier] * DAY_MS;
}

/** What survives at `now`: the runs (by tier) a restore could still use. */
export function surviving(runs: readonly RunRef[], now: Date): RunRef[] {
  return runs.filter((r) => !isExpired(r.tier, r.at, now));
}
