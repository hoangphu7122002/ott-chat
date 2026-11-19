import { sql as dsql } from 'drizzle-orm';
import { uuidv7 } from '@ott/kernel';
import { openDatabase } from '@ott/platform/postgres';
import { afterAll, describe, expect, it } from 'vitest';
import { toStoreError } from '@identity/adapters/outbound/store/superadmin-guard.js';
import { asOperator, createTestProfile, db, grantRoleRow, sql, type Tx } from './support.js';

/**
 * D-161: the database's own backstop for superadmin immutability. Every test
 * that would change shared state runs in a transaction it rolls back, or acts
 * only on accounts it created (D-90).
 */

const URL = process.env['DATABASE_URL'] ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';
const ROLLBACK = new Error('rollback');

/** Runs `body` in a transaction that never commits; returns what it returned, or the error that ended it. */
const inRollback = async <T>(body: (tx: Tx) => Promise<T>): Promise<{ value?: T; error?: unknown }> => {
  const out: { value?: T; error?: unknown } = {};
  await sql
    .begin(async (tx) => {
      out.value = await body(tx);
      throw ROLLBACK;
    })
    .catch((error: unknown) => {
      if (error !== ROLLBACK) out.error = error;
    });
  return out;
};

const sqlstate = (error: unknown): unknown => (error as { code?: unknown } | undefined)?.code;

const seedSuperadmin = async () => {
  const profile = await createTestProfile();
  await grantRoleRow(profile.id, 'superadmin');
  return profile;
};

const LIVE_SUPERADMIN = (userId: string) =>
  sql<{ n: number }[]>`select count(*)::int as n from identity.account_roles
    where user_id = ${userId} and role = 'superadmin' and revoked_at is null and deleted_at is null`;

describe('superadmin guard: no path removes or makes one without the operator override', () => {
  const attempts: [string, (tx: Tx, id: string) => Promise<unknown>][] = [
    [
      'revoke the role',
      (tx, id) => tx`update identity.account_roles set revoked_at = now() where user_id = ${id}`,
    ],
    [
      'soft-delete the role row',
      (tx, id) => tx`update identity.account_roles set deleted_at = now() where user_id = ${id}`,
    ],
    [
      'rename the role',
      (tx, id) => tx`update identity.account_roles set role = 'admin' where user_id = ${id}`,
    ],
    ['hard-delete the role row', (tx, id) => tx`delete from identity.account_roles where user_id = ${id}`],
    [
      'soft-delete the account',
      (tx, id) => tx`update identity.profiles set deleted_at = now() where id = ${id}`,
    ],
    [
      'lock the sign-in',
      (tx, id) => tx`update auth.users set banned_until = now() + interval '1 day' where id = ${id}`,
    ],
    ['delete the sign-in', (tx, id) => tx`delete from auth.users where id = ${id}`],
  ];

  for (const [name, attempt] of attempts) {
    it(`refuses to ${name} (OT001)`, async () => {
      const root = await seedSuperadmin();
      const { error } = await inRollback((tx) => attempt(tx, root.id));
      expect(sqlstate(error)).toBe('OT001');
      expect((await LIVE_SUPERADMIN(root.id))[0]?.n).toBe(1);
    });
  }

  it('refuses to make a superadmin, by insert or by renaming an admin grant', async () => {
    const someone = await createTestProfile();
    const insert = await inRollback(
      (tx) => tx`insert into identity.account_roles (user_id, role) values (${someone.id}, 'superadmin')`,
    );
    expect(sqlstate(insert.error)).toBe('OT001');
    await grantRoleRow(someone.id, 'admin');
    const rename = await inRollback(
      (tx) => tx`update identity.account_roles set role = 'superadmin' where user_id = ${someone.id}`,
    );
    expect(sqlstate(rename.error)).toBe('OT001');
  });

  it('leaves admins alone: an admin is revoked, locked and soft-deleted freely', async () => {
    const admin = await createTestProfile();
    await grantRoleRow(admin.id, 'admin');
    const { error } = await inRollback(async (tx) => {
      await tx`update identity.account_roles set revoked_at = now() where user_id = ${admin.id}`;
      await tx`update auth.users set banned_until = now() + interval '1 day' where id = ${admin.id}`;
      await tx`update identity.profiles set deleted_at = now() where id = ${admin.id}`;
    });
    expect(error).toBeUndefined();
  });

  it('a lifted lock (banned_until in the past) is not a lock', async () => {
    const root = await seedSuperadmin();
    const { error } = await inRollback(
      (tx) => tx`update auth.users set banned_until = now() - interval '1 day' where id = ${root.id}`,
    );
    expect(error).toBeUndefined();
  });

  it('the service maps the refusal to 409 SUPERADMIN_PROTECTED, through drizzle', async () => {
    const root = await seedSuperadmin();
    let caught: unknown = null;
    try {
      await db.execute(dsql`update identity.profiles set deleted_at = now() where id = ${root.id}`);
    } catch (error) {
      caught = error;
    }
    expect(toStoreError('test', caught)).toMatchObject({
      code: 'CONFLICT',
      detail: { reason: 'SUPERADMIN_PROTECTED' },
    });
  });
});

describe('superadmin guard: the operator override still keeps one active superadmin', () => {
  it('with another active superadmin, the operator may revoke one', async () => {
    const root = await seedSuperadmin();
    await seedSuperadmin();
    const { error } = await inRollback(async (tx) => {
      await asOperator(tx);
      await tx`update identity.account_roles set revoked_at = now() where user_id = ${root.id} and role = 'superadmin'`;
    });
    expect(error).toBeUndefined();
  });

  /**
   * Other test files commit new superadmins in parallel (D-90); one committed
   * mid-test would be counted. Holding this lock until the rollback makes them
   * wait a few milliseconds instead.
   */
  const holdOffNewGrants = async (tx: Tx) => {
    await tx`lock table identity.account_roles in share row exclusive mode`;
  };

  /**
   * "The last active superadmin" is a property of the whole table, which no test
   * may count (D-90), so the other superadmins are retired inside a transaction
   * that rolls back.
   */
  it('the last active superadmin cannot be revoked, locked or deleted, even by the operator', async () => {
    const root = await seedSuperadmin();
    const last: [string, (tx: Tx) => Promise<unknown>][] = [
      ['revoke', (tx) => tx`update identity.account_roles set revoked_at = now() where user_id = ${root.id}`],
      [
        'lock',
        (tx) => tx`update auth.users set banned_until = now() + interval '1 day' where id = ${root.id}`,
      ],
      ['delete', (tx) => tx`update identity.profiles set deleted_at = now() where id = ${root.id}`],
    ];
    for (const [name, attempt] of last) {
      const { error } = await inRollback(async (tx) => {
        await asOperator(tx);
        await holdOffNewGrants(tx);
        await tx`update identity.account_roles set revoked_at = now()
                 where role = 'superadmin' and user_id <> ${root.id}
                   and revoked_at is null and deleted_at is null`;
        await attempt(tx);
      });
      expect([name, sqlstate(error)]).toEqual([name, 'OT001']);
    }
  });

  it('a superadmin who is already locked does not count: the operator may remove them; the keeper stays', async () => {
    const root = await seedSuperadmin();
    const keeper = await seedSuperadmin();
    const { value, error } = await inRollback(async (tx) => {
      await asOperator(tx);
      await holdOffNewGrants(tx);
      await tx`update identity.account_roles set revoked_at = now()
               where role = 'superadmin' and user_id not in (${root.id}, ${keeper.id})
                 and revoked_at is null and deleted_at is null`;
      await tx`update auth.users set banned_until = now() + interval '1 day' where id = ${root.id}`;
      await tx`update identity.account_roles set revoked_at = now() where user_id = ${root.id}`;
      await tx`savepoint keeper`;
      const refused =
        await tx`update identity.account_roles set revoked_at = now() where user_id = ${keeper.id}`
          .then(() => null)
          .catch((e: unknown) => sqlstate(e));
      await tx`rollback to savepoint keeper`;
      return refused;
    });
    expect(error).toBeUndefined();
    expect(value).toBe('OT001');
  });
});

describe('superadmin guard: concurrent removals are serialised by one advisory lock', () => {
  const c1 = openDatabase(URL);
  const c2 = openDatabase(URL);
  afterAll(async () => {
    await c1.sql.end();
    await c2.sql.end();
  });

  it('a second removal waits for the first, then counts what the first committed', async () => {
    const a = await seedSuperadmin();
    const b = await seedSuperadmin();

    let release: () => void = () => undefined;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holding: () => void = () => undefined;
    const held = new Promise<void>((resolve) => {
      holding = resolve;
    });

    // c1 revokes A and holds its transaction open, with the advisory lock taken.
    const first = c1.sql.begin(async (tx) => {
      await asOperator(tx);
      await tx`update identity.account_roles set revoked_at = now() where user_id = ${a.id} and role = 'superadmin'`;
      holding();
      await released;
    });
    await held;

    // c2 tries to revoke B: the guard must wait on the same lock before counting.
    const c2Pid = (await c2.sql<{ pid: number }[]>`select pg_backend_pid() as pid`)[0]?.pid;
    let sawA: boolean | null = null;
    const second = c2.sql
      .begin(async (tx) => {
        await asOperator(tx);
        await tx`update identity.account_roles set revoked_at = now() where user_id = ${b.id} and role = 'superadmin'`;
        // After the wait, a new statement sees what c1 committed (READ COMMITTED).
        const rows = await tx<{ revoked: boolean }[]>`
          select bool_and(revoked_at is not null) as revoked from identity.account_roles
          where user_id = ${a.id} and role = 'superadmin'`;
        sawA = rows[0]?.revoked ?? null;
        throw ROLLBACK;
      })
      .catch((error: unknown) => {
        if (error !== ROLLBACK) throw error;
      });

    let waiting = false;
    for (let i = 0; i < 50 && !waiting; i += 1) {
      const rows = await sql<{ n: number }[]>`
        select count(*)::int as n from pg_locks
        where locktype = 'advisory' and not granted and pid = ${c2Pid ?? -1}`;
      waiting = (rows[0]?.n ?? 0) > 0;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    expect(waiting).toBe(true);

    release();
    await first;
    await second;
    expect(sawA).toBe(true);
    // A is revoked (committed by c1); B kept, because c2 rolled back.
    expect((await LIVE_SUPERADMIN(a.id))[0]?.n).toBe(0);
    expect((await LIVE_SUPERADMIN(b.id))[0]?.n).toBe(1);
  });
});

describe('bootstrap_superadmin (D-161)', () => {
  it('promotes a live account by email, idempotently, with an operator audit row; no account is not an error', async () => {
    const someone = await createTestProfile();
    const { value, error } = await inRollback(async (tx) => {
      const first = await tx<
        { r: string }[]
      >`select identity.bootstrap_superadmin(${someone.email.toUpperCase()}) as r`;
      const again = await tx<{ r: string }[]>`select identity.bootstrap_superadmin(${someone.email}) as r`;
      const none = await tx<
        { r: string }[]
      >`select identity.bootstrap_superadmin(${`nobody-${uuidv7()}@example.test`}) as r`;
      const override = await tx<
        { v: string | null }[]
      >`select current_setting('ott.superadmin_override', true) as v`;
      const audited = await tx<{ action: string; role: string; actor_id: string }[]>`
        select action, role, actor_id from identity.admin_audit where target_id = ${someone.id}`;
      return {
        results: [first[0]?.r, again[0]?.r, none[0]?.r],
        override: override[0]?.v ?? '',
        audited,
      };
    });
    expect(error).toBeUndefined();
    expect(value).toEqual({
      results: ['granted', 'already superadmin', 'no account'],
      override: '',
      audited: [
        { action: 'grant_role', role: 'superadmin', actor_id: '00000000-0000-0000-0000-000000000000' },
      ],
    });
  });
});
