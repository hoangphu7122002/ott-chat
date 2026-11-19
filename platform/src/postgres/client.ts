import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { poolMax, poolTimeouts, tlsOptions } from './pool-options.js';

/**
 * The one place that knows how a database is opened.
 *
 * ⚠️ `prepare: false` is not optional. Supabase's pooler and Neon's `-pooler`
 * endpoint both run PgBouncer-style **transaction mode**, where a connection
 * returns to the pool after every transaction, so a prepared statement created
 * on one is gone by the next. Locally the app connects straight to Postgres and
 * prepared statements work — which means getting this wrong is green on a
 * laptop and broken in the cloud.
 */
const open = (url: string, max: number = poolMax(process.env)) => {
  const sql = postgres(url, {
    prepare: false,
    // Default 5, `DB_POOL_MAX` overrides; why, and the connection math, in `pool-options.ts`.
    max,
    // Timeouts and why `statement_timeout` is absent: see `pool-options.ts`.
    // postgres.js has no pool 'error' event to subscribe to: an error on an idle
    // connection is not thrown anywhere — the connection closes and the next
    // query opens a fresh one — so there is nothing here that can crash the process.
    ...poolTimeouts(process.env),
    // `DB_TLS=verify` checks the certificate of Neon hosts only; unset, nothing
    // is added and the URL's `sslmode` stands. See `tlsOptions`.
    ...tlsOptions(process.env, url),
  });
  return { sql, db: drizzle(sql) };
};

const DEFAULT_LOCAL_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

/**
 * The function's database, from `DATABASE_URL`. On Lambda that is the only one
 * there is: each function's environment names its own service's database.
 *
 * Created at module top level, never inside a handler (AGENTS.md rule 8).
 */
export const { sql, db } = open(process.env.DATABASE_URL ?? DEFAULT_LOCAL_URL);

/**
 * A second, named database — for the one process that hosts more than one
 * service (`tools/dev-server`), and for a service's own integration tests, once
 * that service has a database of its own. A Lambda never needs this.
 */
export const openDatabase = (url: string, options: { readonly max?: number } = {}) => open(url, options.max);

/** What an adapter is handed. Named for the role, not the vendor. */
export type Database = typeof db;
export type Sql = typeof sql;
