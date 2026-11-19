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
 *   for 20 s, so a frozen Lambda container does not wake to a socket the pooler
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
export const DEFAULT_IDLE_TIMEOUT_SEC = 20;

const positiveInt = (raw: string | undefined, fallback: number): number => {
  if (raw === undefined) return fallback;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : fallback;
};

export const poolTimeouts = (
  env: Readonly<Record<string, string | undefined>>,
): { readonly connect_timeout: number; readonly idle_timeout: number } => ({
  connect_timeout: positiveInt(env['DB_CONNECT_TIMEOUT_SEC'], DEFAULT_CONNECT_TIMEOUT_SEC),
  idle_timeout: positiveInt(env['DB_IDLE_TIMEOUT_SEC'], DEFAULT_IDLE_TIMEOUT_SEC),
});
