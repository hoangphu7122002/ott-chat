/**
 * Pool timeouts, in postgres.js's own unit (seconds). Separate from `client.ts`
 * so it is a pure function of the environment and can be tested without opening
 * anything.
 *
 * - `connect_timeout` (library default 30 s): a Neon compute that scaled to zero
 *   wakes in a few hundred ms, so 8 s covers a cold start with room to spare and
 *   still fails before an API Gateway request (29 s) or a Lambda does. A refused
 *   or black-holed connect becomes a `CONNECT_TIMEOUT` error that
 *   `toAppError` maps to 503 UNAVAILABLE.
 * - `idle_timeout` (library default: never): close a connection that has sat idle
 *   for 15 s, so idle containers release their pooler connections and a frozen one does not wake to a socket the pooler
 *   dropped long ago. The next query simply opens a new one.
 *
 * Deliberately **not** set: `statement_timeout`. postgres.js sends it as a
 * startup parameter, and PgBouncer-style poolers (Supabase, Neon `-pooler`) can
 * reject unknown startup parameters, which would take every service down. postgres.js
 * also has no client-side `query_timeout`. A per-query limit, if one is wanted
 * later, is `SET LOCAL statement_timeout` inside a transaction.
 *
 * Overridable with `DB_CONNECT_TIMEOUT_SEC` / `DB_IDLE_TIMEOUT_SEC`; an absent or
 * malformed value falls back to the default.
 */
export const DEFAULT_CONNECT_TIMEOUT_SEC = 8;
export const DEFAULT_IDLE_TIMEOUT_SEC = 15;

const positiveInt = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

/**
 * Connections per container (`max`). 5, not 1: one slow query no longer blocks
 * every other query of the same request. Connection math: pooled endpoints
 * (Neon `-pooler`, Supavisor) multiplex client connections, so containers x 5
 * client connections land on the pooler (Neon allows thousands of client
 * connections), not on Postgres. A **direct** URL must set `DB_POOL_MAX` lower.
 * Set `DB_POOL_MAX=1` to restore the old behaviour.
 */
export const DEFAULT_POOL_MAX = 5;

export const poolMax = (env: Readonly<Record<string, string | undefined>>): number =>
  positiveInt(env['DB_POOL_MAX'], DEFAULT_POOL_MAX);

export const poolTimeouts = (
  env: Readonly<Record<string, string | undefined>>,
): { readonly connect_timeout: number; readonly idle_timeout: number } => ({
  connect_timeout: positiveInt(env['DB_CONNECT_TIMEOUT_SEC'], DEFAULT_CONNECT_TIMEOUT_SEC),
  idle_timeout: positiveInt(env['DB_IDLE_TIMEOUT_SEC'], DEFAULT_IDLE_TIMEOUT_SEC),
});
