import { openDatabase } from '@ott/platform/postgres';

/**
 * ai's own database (D-184) — the local stand-in from docker-compose.yml, direct
 * rather than pooled so a failing test's statement is the one reported. Not
 * `@ott/platform/postgres`'s `db`, which is the Supabase database identity's
 * tests use.
 */
const AI_LOCAL_URL = 'postgresql://ai_owner:local@127.0.0.1:54435/ai';
export const { db, sql } = openDatabase(process.env['AI_DATABASE_URL'] ?? AI_LOCAL_URL);
