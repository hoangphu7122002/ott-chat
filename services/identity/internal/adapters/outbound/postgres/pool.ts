import { Pool } from 'pg';

/**
 * The transaction-mode pooler port (AGENTS.md — pooler port 6543 = transaction
 * mode in the cloud; locally `supabase start` prints 54322). Falls back to the
 * documented local default so a fresh clone with `make dev-up` running needs no
 * extra setup; a deployed Lambda always sets `DATABASE_URL` for real.
 *
 * Initialised at module top level (AGENTS.md rule 8) — never inside a handler.
 */
const DEFAULT_LOCAL_DATABASE_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL ?? DEFAULT_LOCAL_DATABASE_URL,
});
