import { sql } from 'drizzle-orm';
import {
  createRateLimiter,
  err,
  ok,
  resolveRateRules,
  systemClock,
  type Clock,
  type RateCounter,
  type RateLimiter,
  type RateRules,
} from '@ott/kernel';
import type { Database } from './client.js';
import { toAppError } from './errors.js';

/**
 * The counter behind the per-user rate limiter (E06, D-148), on the service's own
 * Postgres. Each service that limits keeps a `<schema>.rate_counters` table in its
 * own schema (AGENTS rule 6 — a service writes only its own schema), and this one
 * implementation serves them all, which is why it takes the schema as a value and
 * not as a name it knows.
 *
 * ```sql
 * create table <schema>.rate_counters (
 *   counter_key  text        not null,   -- '<rule>:<user id>'
 *   window_start timestamptz not null,
 *   hits         integer     not null,
 *   expires_at   timestamptz not null,
 *   created_at / updated_at / deleted_at,
 *   primary key (counter_key, window_start)
 * );
 * ```
 *
 * One statement per check: an upsert that adds one and returns the new count, so
 * two concurrent requests cannot both read "29" and both be allowed. Pruning is
 * piggy-backed, not scheduled — the first hit of a new window deletes a bounded
 * batch of expired rows (indexed on `expires_at`), so no cron and no always-on
 * resource exists for this (D-148). A failed prune is ignored: it costs disk, not
 * correctness.
 */
const SCHEMA = /^[a-z_]+$/;
const PRUNE_BATCH = 200;

export const createRateCounter = (db: Database, schema: string): RateCounter => {
  if (!SCHEMA.test(schema)) throw new Error(`createRateCounter: not a schema name: ${schema}`);
  const table = sql`${sql.identifier(schema)}.${sql.identifier('rate_counters')}`;

  return {
    async increment(key, windowStartMs, expiresAtMs) {
      let hits: number;
      try {
        const rows = await db.execute<{ hits: number }>(sql`
          insert into ${table} (counter_key, window_start, hits, expires_at)
          values (${key}, ${new Date(windowStartMs).toISOString()}::timestamptz, 1,
                  ${new Date(expiresAtMs).toISOString()}::timestamptz)
          on conflict (counter_key, window_start) do update
             set hits = ${table}.hits + 1, updated_at = now(), deleted_at = null
          returning hits`);
        const first = rows[0];
        if (first === undefined) return err(toAppError('rate counter', new Error('no row returned')));
        hits = Number(first.hits);
      } catch (cause) {
        return err(toAppError('rate counter', cause));
      }

      if (hits === 1) {
        try {
          await db.execute(sql`
            delete from ${table}
             where ctid in (select ctid from ${table}
                             where expires_at < ${new Date(windowStartMs).toISOString()}::timestamptz
                             limit ${PRUNE_BATCH})`);
        } catch {
          // best effort — see the header
        }
      }
      return ok(hits);
    },
  };
};

export interface PostgresRateLimiterOptions {
  readonly db: Database;
  /** The calling service's own schema — where its `rate_counters` table lives. */
  readonly schema: string;
  /** The service's rule defaults; `RATE_LIMITS` in `env` overrides them by name. */
  readonly defaults: RateRules;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly clock?: Clock;
}

/**
 * The whole composition a service entrypoint needs, in one call, so chat,
 * identity and the dev server cannot wire it three different ways: counter on
 * the service's own schema, rules = defaults + `RATE_LIMITS`, system clock, and
 * one stderr line per container when the counter fails (the limiter then fails
 * open — see `RateLimiter.take`). Created at module top level (AGENTS rule 8).
 */
export const createPostgresRateLimiter = (options: PostgresRateLimiterOptions): RateLimiter => {
  let reported = false;
  return createRateLimiter({
    counter: createRateCounter(options.db, options.schema),
    clock: options.clock ?? systemClock,
    rules: resolveRateRules(options.defaults, (options.env ?? process.env)['RATE_LIMITS']),
    onStoreError: (error, ruleName) => {
      if (reported) return;
      reported = true;
      process.stderr.write(
        `${JSON.stringify({ level: 'warn', msg: 'rate limiter counter failed; allowing', rule: ruleName, schema: options.schema, error: error.message })}\n`,
      );
    },
  });
};
