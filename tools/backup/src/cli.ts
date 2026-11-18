/**
 * Dumps the LOCAL databases (docker-compose Neon stand-ins and `supabase start`) into a directory,
 * in exactly the layout and format the Lambda writes to S3. It is how the dump format and the
 * restore drill are exercised without AWS:
 *
 *   pnpm exec tsx tools/backup/src/cli.ts <out-dir>        (make db-backup-local)
 *
 * Local credentials are the public, documented defaults of docker-compose.yml and the Supabase CLI.
 */
import { DEFAULT_MAX_TABLE_BYTES, dumpTarget } from '@backup/dump';
import { fsStore } from '@backup/fs-store';
import { openPostgresSource } from '@backup/postgres-source';
import type { Target } from '@backup/selection';

const LOCAL: (Target & { url: string })[] = [
  {
    name: 'supabase',
    param: '-',
    url: 'postgresql://postgres:postgres@127.0.0.1:54322/postgres',
    include: ['public', 'identity', 'notification', 'ai', 'auth.users', 'auth.identities'],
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
];

const out = process.argv[2];
if (!out) {
  console.error('usage: cli.ts <out-dir>');
  process.exit(2);
}

let failed = false;
for (const t of LOCAL) {
  const source = await openPostgresSource(t.url, t.include);
  const r = await dumpTarget(t.name, source, fsStore(out), {
    maxTableBytes: DEFAULT_MAX_TABLE_BYTES,
    deadline: Date.now() + 14 * 60_000,
    now: () => new Date(),
  });
  process.stdout.write(
    `${r.ok ? 'ok  ' : 'FAIL'} ${t.name.padEnd(10)} ${r.tables} tables  ${r.rows} rows  ${r.bytes} bytes gz  ${r.ms} ms${r.error ? `  ${r.error}` : ''}\n`,
  );
  failed ||= !r.ok;
}
process.exit(failed ? 1 : 0);
