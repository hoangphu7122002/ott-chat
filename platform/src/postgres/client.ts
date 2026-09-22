import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';

/**
 * The one place that knows which database this is.
 *
 * ⚠️ `prepare: false` is not optional. Supabase's pooler runs in **transaction
 * mode**, where a connection returns to the pool after every statement, so a
 * prepared statement created on one is gone by the next. Locally the app connects
 * straight to Postgres and prepared statements work — which means getting this
 * wrong is green on a laptop and broken in the cloud.
 *
 * Created at module top level, never inside a handler (AGENTS.md rule 8).
 */
const DEFAULT_LOCAL_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

export const sql = postgres(process.env.DATABASE_URL ?? DEFAULT_LOCAL_URL, {
  prepare: false,
  max: 1, // one connection per Lambda container; the pooler multiplexes, not us
});

export const db = drizzle(sql);

/** What an adapter is handed. Named for the role, not the vendor. */
export type Database = typeof db;
