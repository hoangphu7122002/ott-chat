import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAdminAccountRepository } from '@identity/adapters/outbound/store/admin-account-repository.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import { createTestProfile, db, grantRoleRow, softDeleteProfile, sql } from './support.js';

const repo = createAdminAccountRepository(db);

/** A tag no other test shares, so a search finds only this test's rows (D-90). */
const tag = (): string => `t${uuidv7().replace(/-/g, '').slice(-14)}`;

const must = <T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const bannedUntil = async (id: string): Promise<Date | null> => {
  const rows = await sql<{ banned_until: string | Date | null }[]>`
    select banned_until from auth.users where id = ${id}`;
  const value = rows[0]?.banned_until ?? null;
  return value === null ? null : new Date(value);
};

const auditFor = (targetId: string) =>
  sql<{ actor_id: string; action: string; reason: string | null }[]>`
    select actor_id, action, reason from identity.admin_audit
    where target_id = ${targetId} order by created_at, id`;

const find = async (id: string): Promise<AdminAccount | null> => must(await repo.find(id));

describe('the admin account repository (D-126)', () => {
  it('lists newest first, pages with a keyset cursor, and leaves no gap or repeat', async () => {
    const t = tag();
    const a = await createTestProfile({ displayName: `${t} a` });
    const b = await createTestProfile({ displayName: `${t} b` });
    const c = await createTestProfile({ displayName: `${t} c` });

    const first = must(await repo.list(t, 2, null));
    expect(first.items.map((i) => i.userId)).toEqual([c.id, b.id]);
    expect(first.nextCursor).not.toBeNull();
    expect(first.nextCursor).toMatch(/^[A-Za-z0-9_-]+$/);

    const second = must(await repo.list(t, 2, first.nextCursor));
    expect(second.items.map((i) => i.userId)).toEqual([a.id]);
    expect(second.nextCursor).toBeNull();
  });

  it('exact page size gives no cursor', async () => {
    const t = tag();
    await createTestProfile({ displayName: `${t} a` });
    await createTestProfile({ displayName: `${t} b` });
    expect(must(await repo.list(t, 2, null)).nextCursor).toBeNull();
  });

  it('searches email or display name, ignoring accents and case', async () => {
    const t = tag();
    const accented = await createTestProfile({ displayName: `${t} Trần` });
    const plain = await createTestProfile({ displayName: `${t} TRAN` });
    await createTestProfile({ displayName: `${t} Lê` });

    const byAccentless = must(await repo.list(`${t} tran`, 50, null));
    expect(byAccentless.items.map((i) => i.userId).sort()).toEqual([accented.id, plain.id].sort());
    const byAccented = must(await repo.list(`${t} TRẦN`, 50, null));
    expect(byAccented.items).toHaveLength(2);

    const byEmail = must(await repo.list(accented.email.toUpperCase(), 50, null));
    expect(byEmail.items.map((i) => i.userId)).toEqual([accented.id]);
  });

  it('treats % and _ in the search text as literal characters', async () => {
    const t = tag();
    await createTestProfile({ displayName: `${t} abc` });
    expect(must(await repo.list(`${t} a%c`, 50, null)).items).toHaveLength(0);
    expect(must(await repo.list(`${t} a_c`, 50, null)).items).toHaveLength(0);
  });

  it('rejects a malformed cursor as INVALID', async () => {
    for (const cursor of ['not-base64-json', Buffer.from('[1,2]').toString('base64url')]) {
      const result = await repo.list(null, 10, cursor);
      expect(result.ok ? null : result.error.code).toBe('INVALID');
    }
  });

  it('reports lockedUntil only while the ban is in the future, deleted, and isAdmin', async () => {
    const user = await createTestProfile();
    expect((await find(user.id))?.lockedUntil).toBeNull();

    await sql`update auth.users set banned_until = now() - interval '1 hour' where id = ${user.id}`;
    expect((await find(user.id))?.lockedUntil).toBeNull();

    await sql`update auth.users set banned_until = now() + interval '1 hour' where id = ${user.id}`;
    const locked = (await find(user.id))?.lockedUntil;
    expect(locked).toBeInstanceOf(Date);
    expect(locked!.getTime()).toBeGreaterThan(Date.now());

    expect((await find(user.id))?.deleted).toBe(false);
    await softDeleteProfile(user.id);
    expect((await find(user.id))?.deleted).toBe(true);

    expect((await find(user.id))?.isAdmin).toBe(false);
    await grantRoleRow(user.id, 'admin');
    expect(await find(user.id)).toMatchObject({ isAdmin: true, roles: ['admin'] });
    await sql`update identity.account_roles set revoked_at = now() where user_id = ${user.id}`;
    expect(await find(user.id)).toMatchObject({ isAdmin: false, roles: [] });
  });

  it('find answers null for an unknown user', async () => {
    expect(await find(uuidv7())).toBeNull();
  });

  it('lock sets banned_until about 100 years out and audits; unlock clears it and audits', async () => {
    const actor = await createTestProfile();
    const target = await createTestProfile();

    must(await repo.lock(actor.id, target.id, 'spam'));
    const until = await bannedUntil(target.id);
    const years = (until!.getTime() - Date.now()) / (365.25 * 24 * 3600 * 1000);
    expect(years).toBeGreaterThan(99.9);
    expect(years).toBeLessThan(100.1);
    expect((await find(target.id))?.lockedUntil).not.toBeNull();

    must(await repo.unlock(actor.id, target.id));
    expect(await bannedUntil(target.id)).toBeNull();
    expect((await find(target.id))?.lockedUntil).toBeNull();

    expect(await auditFor(target.id)).toEqual([
      { actor_id: actor.id, action: 'lock', reason: 'spam' },
      { actor_id: actor.id, action: 'unlock', reason: null },
    ]);
  });

  it('an unknown user is NOT_FOUND and writes no audit row', async () => {
    const actor = await createTestProfile();
    const ghost = uuidv7();
    const result = await repo.lock(actor.id, ghost, null);
    expect(result.ok ? null : result.error.code).toBe('NOT_FOUND');
    expect(await auditFor(ghost)).toEqual([]);
  });

  it('a failure after the update rolls the ban back with the audit row', async () => {
    const actor = await createTestProfile();
    const target = await createTestProfile();
    // Postgres text cannot hold NUL: the audit insert fails *after* banned_until was updated.
    const result = await repo.lock(actor.id, target.id, 'bad\u0000reason');
    expect(result.ok).toBe(false);
    expect(await bannedUntil(target.id)).toBeNull();
    expect(await auditFor(target.id)).toEqual([]);
  });

  // The ticket asks for: a locked user's password grant fails against local GoTrue, an unlocked one succeeds.
  // Not possible from this suite: integration tests run against a private `scripts/db-branch.sh` database, which has no
  // GoTrue attached (GoTrue at 127.0.0.1:54321 reads the shared `postgres` database, which these tests must never touch),
  // so a ban written here is invisible to it. The column assertions above are what this suite can prove.
  it.skip('a locked user cannot sign in with a password; an unlocked one can (needs GoTrue on the same database)', () => {});
});
