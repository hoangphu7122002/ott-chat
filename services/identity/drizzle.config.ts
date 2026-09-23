import type { Config } from 'drizzle-kit';

/**
 * Drizzle **reads** the schema; it never owns it. Migrations stay SQL files under
 * `supabase/migrations` (D-64), and `drizzle-kit pull` regenerates the TypeScript
 * from whatever those migrations actually produced — so the row types cannot
 * drift from the database the way a hand-written interface does.
 *
 * One config per service, because `schemaFilter` and the output path are both
 * per-service and drizzle-kit takes one of each per run. A single root config
 * regenerated exactly one service and left every other one to go quietly stale
 * after a migration — which is how this file came to exist.
 *
 * `LOCAL_DATABASE_URL` lets this point at a branch database
 * (`make db-branch NAME=…`) rather than the shared one.
 */
export default {
  dialect: 'postgresql',
  schema: './internal/adapters/outbound/store/schema.ts',
  out: './.drizzle',
  dbCredentials: {
    url: process.env.LOCAL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  },
  schemaFilter: ['identity'],
  casing: 'snake_case',
} satisfies Config;
