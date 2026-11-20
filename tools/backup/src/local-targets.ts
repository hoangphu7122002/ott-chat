import type { Target } from '@backup/selection';

/**
 * The LOCAL databases `cli.ts` dumps: `supabase start` and the docker-compose Neon stand-ins.
 * Local credentials are the public, documented defaults of docker-compose.yml and the Supabase CLI.
 *
 * Kept apart from `cli.ts` (which runs on import) so a unit test can hold this list to the
 * Terraform one: a database added to `neon.tf` and not here is not drilled, and not here is the
 * one a restore drill would pass without ever having restored it.
 */
const DEFAULTS: readonly (Target & { url: string })[] = [
  {
    name: 'supabase',
    param: '-',
    url: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    // identity and the sign-in. notification and ai moved to Neon (D-184).
    include: ['public', 'identity', 'auth.users', 'auth.identities'],
  },
  {
    name: 'chat',
    param: '-',
    url: 'postgresql://chat_owner:local@127.0.0.1:54432/chat',
    include: ['public', 'chat'],
  },
  {
    name: 'analytics',
    param: '-',
    url: 'postgresql://analytics_owner:local@127.0.0.1:54433/analytics',
    include: ['public', 'analytics'],
  },
  {
    name: 'notification',
    param: '-',
    url: 'postgresql://notification_owner:local@127.0.0.1:54434/notification',
    include: ['public', 'notification'],
  },
  {
    name: 'ai',
    param: '-',
    url: 'postgresql://ai_owner:local@127.0.0.1:54435/ai',
    include: ['public', 'ai'],
  },
];

/**
 * `OTT_LOCAL_URL_<NAME>` (e.g. `OTT_LOCAL_URL_NOTIFICATION`) points one target at a database of your
 * own, so a dump on a branch reads that one. (The drill's server is `OTT_DRILL_URL_<NAME>`,
 * `scripts/db-restore-drill.sh`.)
 */
export const LOCAL: readonly (Target & { url: string })[] = DEFAULTS.map((t) => ({
  ...t,
  url: process.env[`OTT_LOCAL_URL_${t.name.toUpperCase()}`] ?? t.url,
}));
