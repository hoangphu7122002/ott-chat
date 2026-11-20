import { openDatabase } from '@ott/platform/postgres';

/**
 * notification's own database (D-184) — the local stand-in from
 * docker-compose.yml, direct rather than pooled so a failing test's statement
 * is the one reported. Not `@ott/platform/postgres`'s `db`, which is the
 * Supabase database identity's tests use.
 *
 * Nothing to seed: this service reads no other service's tables (D-129).
 */
const NOTIFICATION_LOCAL_URL = 'postgresql://notification_owner:local@127.0.0.1:54434/notification';
export const { db, sql } = openDatabase(process.env['NOTIFICATION_DATABASE_URL'] ?? NOTIFICATION_LOCAL_URL);
