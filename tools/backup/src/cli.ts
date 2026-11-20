/**
 * Dumps the LOCAL databases (docker-compose Neon stand-ins and `supabase start`; `local-targets.ts`) into a directory,
 * in exactly the layout and format the Lambda writes to S3. It is how the dump format and the
 * restore drill are exercised without AWS:
 *
 *   pnpm exec tsx tools/backup/src/cli.ts <out-dir>        (make db-backup-local)
 */
import { DEFAULT_MAX_TABLE_BYTES, dumpTarget } from '@backup/dump';
import { fsStore } from '@backup/fs-store';
import { LOCAL } from '@backup/local-targets';
import { openPostgresSource } from '@backup/postgres-source';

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
    `${r.ok ? 'ok  ' : 'FAIL'} ${t.name.padEnd(13)} ${r.tables} tables  ${r.rows} rows  ${r.bytes} bytes gz  ${r.ms} ms${r.error ? `  ${r.error}` : ''}\n`,
  );
  failed ||= !r.ok;
}
process.exit(failed ? 1 : 0);
