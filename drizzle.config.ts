import type { Config } from 'drizzle-kit';

/**
 * Drizzle READS the schema; it never owns it. Migrations stay SQL files under
 * supabase/migrations (D-64), and `drizzle-kit pull` regenerates the TypeScript
 * from whatever those migrations actually produced — so the types cannot drift
 * from the database the way a hand-written row interface can.
 */
export default {
  dialect: 'postgresql',
  schema: './services/identity/internal/adapters/outbound/store/schema.ts',
  out: './.drizzle',
  dbCredentials: {
    url: process.env.LOCAL_DATABASE_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
  },
  schemaFilter: ['identity'],
  casing: 'snake_case',
} satisfies Config;
