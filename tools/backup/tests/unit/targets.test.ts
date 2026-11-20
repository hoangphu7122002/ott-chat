import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOCAL } from '@backup/local-targets';

/**
 * One database per service (D-129, D-184) is written in many places: the Terraform that creates
 * the project, the backup and the Sydney restore that must cover it, the local stand-in and its
 * pooler, the migration router, and the drill scripts. Each is a list, and a service missing from
 * one is a database that is migrated but never backed up (or backed up but never drilled) with
 * nothing failing. This holds them to the one list that decides: `neon_services` in `neon.tf`.
 */
const read = (path: string): string => readFileSync(new URL(`../../../../${path}`, import.meta.url), 'utf8');

const neonTf = read('terraform/live/dev/neon.tf');
const backupTf = read('terraform/live/dev/backup.tf');
const drRestoreTf = read('terraform/live/dev/dr-restore.tf');

/** `neon_services = toset(["chat", "analytics", …])` */
const neonServices = (() => {
  const m = /neon_services\s*=\s*toset\(\[([^\]]*)\]\)/.exec(neonTf);
  if (!m) throw new Error('neon_services not found in neon.tf');
  return [...(m[1] ?? '').matchAll(/"([a-z]+)"/g)].map((x) => x[1] as string);
})();

/** The `{ … }` object literal of a Terraform list whose `name = "<name>"`. */
function targetBlock(tf: string, name: string): string {
  const start = tf.search(new RegExp(`name\\s*=\\s*"${name}"`));
  if (start < 0) throw new Error(`no target named ${name}`);
  return tf.slice(start, tf.indexOf('},', start));
}

const list = (block: string, key: string): string[] => {
  const m = new RegExp(`${key}\\s*=\\s*\\[([^\\]]*)\\]`).exec(block);
  if (!m) throw new Error(`no ${key} in block`);
  return [...(m[1] ?? '').matchAll(/"([^"]+)"/g)].map((x) => x[1] as string);
};

describe('the Neon services, from neon.tf', () => {
  it('are the four that left Supabase', () => {
    expect([...neonServices].sort()).toEqual(['ai', 'analytics', 'chat', 'notification']);
  });

  it('each has migrations of its own', () => {
    for (const svc of neonServices) {
      const dir = new URL(`../../../../services/${svc}/db/migrations`, import.meta.url);
      expect(readdirSync(dir).filter((f) => f.endsWith('.sql')).length, svc).toBeGreaterThan(0);
      expect(read('scripts/service-migrate.sh'), svc).toContain(`dir=services/${svc}/db/migrations`);
    }
  });

  it('each is routed to Neon by scripts/service-migrate.sh, and identity and platform are not', () => {
    const script = read('scripts/service-migrate.sh');
    const home = (owner: string): string | undefined =>
      new RegExp(`^\\s*${owner}\\)\\s+dir=\\S+\\s+home=(\\w+);`, 'm').exec(script)?.[1];
    for (const svc of neonServices) expect(home(svc), svc).toBe('neon');
    expect(home('platform')).toBe('supabase');
    expect(home('identity')).toBe('supabase');
  });

  it('each has a local stand-in, a pooler entry and a pooler login', () => {
    const compose = read('docker-compose.yml');
    const ini = read('scripts/neon-local/pgbouncer.ini');
    const users = read('scripts/neon-local/userlist.txt');
    for (const svc of neonServices) {
      expect(compose, svc).toContain(`neon-${svc}:`);
      expect(compose, svc).toContain(`POSTGRES_USER: ${svc}_owner`);
      expect(ini, svc).toContain(`${svc} = host=neon-${svc} port=5432 dbname=${svc}`);
      expect(users, svc).toContain(`"${svc}_owner" "local"`);
    }
  });

  it('each is wired into the Makefile, the checks and the drill scripts', () => {
    const makefile = read('Makefile');
    const drill = read('scripts/db-restore-drill.sh');
    const check = read('scripts/neon-check.sh');
    const dr = read('scripts/dr-check.sh');
    expect(makefile).toMatch(/^DB_OWNERS := .*$/m);
    for (const svc of neonServices) {
      expect(/^DB_OWNERS := (.*)$/m.exec(makefile)?.[1]?.split(' '), svc).toContain(svc);
      expect(/^NEON_SERVICES := (.*)$/m.exec(makefile)?.[1]?.split(' '), svc).toContain(`neon-${svc}`);
      expect(drill, svc).toContain(`${svc}_owner:local@127.0.0.1`);
      expect(drill, svc).toMatch(new RegExp(`^\\s*${svc}\\)\\s+echo "${svc}"`, 'm'));
      expect(check, svc).toMatch(/^services=\(.*\)$/m);
      expect(/^services=\((.*)\)$/m.exec(check)?.[1]?.split(' '), svc).toContain(svc);
      expect(dr, svc).toMatch(new RegExp(`for t in [^;]*\\b${svc}\\b`));
    }
  });
});

describe('every Neon service is backed up (D-151)', () => {
  it('has a backup target with its own schema and the public ledger, from the direct URL', () => {
    for (const svc of neonServices) {
      const block = targetBlock(backupTf, svc);
      expect(block, svc).toContain(`aws_ssm_parameter.neon_database_url_direct["${svc}"].name`);
      expect(list(block, 'include'), svc).toEqual(['public', svc]);
    }
  });

  it('keeps the Supabase target to what is still in Supabase', () => {
    const include = list(targetBlock(backupTf, 'supabase'), 'include');
    expect(include).toEqual(['public', 'identity', 'auth.users', 'auth.identities']);
    for (const svc of neonServices) expect(include, svc).not.toContain(svc);
  });
});

describe('every Neon service is restored into Sydney (D-162)', () => {
  it('has a restore target on its DR project that applies only its own migrations', () => {
    for (const svc of neonServices) {
      const block = targetBlock(drRestoreTf, svc);
      expect(block, svc).toContain(`aws_ssm_parameter.neon_dr_database_url_direct["${svc}"].name`);
      expect(list(block, 'owners'), svc).toEqual([svc]);
    }
  });

  it('builds the Supabase standby from platform and identity only', () => {
    expect(list(targetBlock(drRestoreTf, 'supabase'), 'owners')).toEqual(['platform', 'identity']);
  });

  it('can ship every owner it restores (scripts/deploy-restore.sh)', () => {
    const script = read('scripts/deploy-restore.sh');
    for (const svc of [...neonServices, 'platform', 'identity'])
      expect(script, svc).toMatch(new RegExp(`\\b${svc}:(services/${svc}|platform)/db/migrations`));
  });
});

describe('the local dump (tools/backup/src/local-targets.ts) is the same list as Terraform', () => {
  const byName = new Map(LOCAL.map((t) => [t.name, t]));

  it('names supabase and every Neon service, and nothing else', () => {
    expect([...byName.keys()].sort()).toEqual(['supabase', ...neonServices].sort());
  });

  it('includes what the backup Terraform includes', () => {
    for (const svc of ['supabase', ...neonServices])
      expect(byName.get(svc)?.include, svc).toEqual(list(targetBlock(backupTf, svc), 'include'));
  });

  it('points each Neon service at its own role and database on the local stand-in', () => {
    const compose = read('docker-compose.yml');
    for (const svc of neonServices) {
      const url = new URL(byName.get(svc)?.url ?? '');
      expect(url.username, svc).toBe(`${svc}_owner`);
      expect(url.pathname, svc).toBe(`/${svc}`);
      const block = compose.slice(compose.indexOf(`neon-${svc}:`));
      expect(block.slice(0, block.indexOf('healthcheck')), svc).toContain(`'${url.port}:5432'`);
    }
  });
});
