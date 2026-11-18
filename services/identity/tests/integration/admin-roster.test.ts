import { sql as dsql } from 'drizzle-orm';
import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import type { Database } from '@ott/platform/postgres';
import { createTestProfile, db, softDeleteProfile, sql } from './support.js';

const directory = createAdminDirectory(db);

const must = <T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const codeOf = (result: { ok: boolean; error?: { code: string } }): string | null =>
  result.ok ? null : (result.error?.code ?? null);

const audit = (targetId: string) =>
  sql<{ actor_id: string; action: string; reason: string | null }[]>`
    select actor_id, action, reason from identity.admin_audit
    where target_id = ${targetId} order by created_at, id`;

const adminRows = (userId: string) =>
  sql<{ live: boolean; created_at: string | Date }[]>`
    select deleted_at is null as live, created_at from identity.admins where user_id = ${userId}`;

const events = (userId: string) =>
  sql<{ is_admin: boolean }[]>`
    select (payload->>'isAdmin')::boolean as is_admin from identity.outbox
    where type = 'AdminChanged' and payload->>'userId' = ${userId} order by occurred_at`;

/** A live admin written the way D-125 describes: by hand, with no audit row. */
const seedAdmin = async () => {
  const profile = await createTestProfile();
  await sql`insert into identity.admins (user_id, email) values (${profile.id}, ${profile.email})`;
  return profile;
};

describe('the admin directory: grant (D-154)', () => {
  it('grants an existing account found by email, in any case; audits the actor and queues AdminChanged', async () => {
    const actor = await seedAdmin();
    const target = await createTestProfile({ displayName: 'Grace Hopper' });

    const granted = must(await directory.grant(actor.id, target.email));
    expect(granted.alreadyAdmin).toBe(false);
    expect(granted.admin).toMatchObject({
      userId: target.id,
      email: target.email,
      displayName: 'Grace Hopper',
      grantedByEmail: actor.email,
    });
    expect(must(await directory.isAdmin(target.id))).toBe(true);
    expect(await audit(target.id)).toEqual([{ actor_id: actor.id, action: 'grant', reason: null }]);
    expect((await events(target.id)).map((e) => e.is_admin)).toEqual([true]);
  });

  it('matches the email case-insensitively against what the account stored', async () => {
    const actor = await seedAdmin();
    const target = await createTestProfile();
    await sql`update auth.users set email = ${target.email.toUpperCase()} where id = ${target.id}`;
    const granted = must(await directory.grant(actor.id, target.email));
    expect(granted.admin.userId).toBe(target.id);
  });

  it('is idempotent: granting an admin again writes no second audit row and no event', async () => {
    const actor = await seedAdmin();
    const target = await createTestProfile();
    must(await directory.grant(actor.id, target.email));
    const again = must(await directory.grant(actor.id, target.email));
    expect(again.alreadyAdmin).toBe(true);
    expect(again.admin.grantedByEmail).toBe(actor.email);
    expect(await audit(target.id)).toHaveLength(1);
    expect(await events(target.id)).toHaveLength(1);
  });

  it('granting someone added by hand answers alreadyAdmin and writes nothing', async () => {
    const actor = await seedAdmin();
    const hand = await seedAdmin();
    const result = must(await directory.grant(actor.id, hand.email));
    expect(result.alreadyAdmin).toBe(true);
    expect(result.admin.grantedByEmail).toBeNull();
    expect(await audit(hand.id)).toEqual([]);
  });

  it('NOT_FOUND when no account has the email; nothing is created, nothing audited', async () => {
    const actor = await seedAdmin();
    const email = `nobody-${uuidv7()}@example.test`;
    const result = await directory.grant(actor.id, email);
    expect(codeOf(result)).toBe('NOT_FOUND');
    const users = await sql`select 1 from auth.users where lower(email) = ${email}`;
    const profiles = await sql`select 1 from identity.profiles where lower(email) = ${email}`;
    expect(users.length + profiles.length).toBe(0);
  });

  it('NOT_FOUND for an account whose profile is soft-deleted (a deleted account is no account)', async () => {
    const actor = await seedAdmin();
    const gone = await createTestProfile();
    await softDeleteProfile(gone.id);
    expect(codeOf(await directory.grant(actor.id, gone.email))).toBe('NOT_FOUND');
    expect(await adminRows(gone.id)).toHaveLength(0);
  });

  it('re-granting a revoked admin revives the same row with a new "since" and a second grant audit row', async () => {
    const actor = await seedAdmin();
    const target = await createTestProfile();
    must(await directory.grant(actor.id, target.email));
    const firstSince = new Date((await adminRows(target.id))[0]?.created_at ?? 0);
    must(await directory.revoke(actor.id, target.id));
    expect(must(await directory.isAdmin(target.id))).toBe(false);

    const again = must(await directory.grant(actor.id, target.email));
    expect(again.alreadyAdmin).toBe(false);
    expect(must(await directory.isAdmin(target.id))).toBe(true);
    const rows = await adminRows(target.id);
    expect(rows).toHaveLength(1);
    expect(new Date(rows[0]?.created_at ?? 0).getTime()).toBeGreaterThanOrEqual(firstSince.getTime());
    expect((await audit(target.id)).map((a) => a.action)).toEqual(['grant', 'revoke', 'grant']);
    expect((await events(target.id)).map((e) => e.is_admin)).toEqual([true, false, true]);
  });
});

describe('the admin directory: list and revoke (D-154)', () => {
  it('lists live admins only, with a revoked one absent', async () => {
    const actor = await seedAdmin();
    const kept = await createTestProfile();
    const dropped = await createTestProfile();
    must(await directory.grant(actor.id, kept.email));
    must(await directory.grant(actor.id, dropped.email));
    must(await directory.revoke(actor.id, dropped.id));

    const listed = must(await directory.list());
    const ids = listed.map((a) => a.userId);
    expect(ids).toContain(actor.id);
    expect(ids).toContain(kept.id);
    expect(ids).not.toContain(dropped.id);
    expect(listed.find((a) => a.userId === actor.id)?.grantedByEmail).toBeNull();
    expect(listed.find((a) => a.userId === kept.id)?.grantedByEmail).toBe(actor.email);
  });

  it('revokes with a soft delete, an audit row and an AdminChanged(false); the row is kept', async () => {
    const actor = await seedAdmin();
    const target = await seedAdmin();
    must(await directory.revoke(actor.id, target.id));
    expect(must(await directory.isAdmin(target.id))).toBe(false);
    expect((await adminRows(target.id))[0]?.live).toBe(false);
    expect(await audit(target.id)).toEqual([{ actor_id: actor.id, action: 'revoke', reason: null }]);
    expect((await events(target.id)).map((e) => e.is_admin)).toEqual([true, false]);
  });

  it('refuses yourself and an unknown admin, and writes nothing', async () => {
    const actor = await seedAdmin();
    const stranger = await createTestProfile();
    expect(codeOf(await directory.revoke(actor.id, actor.id))).toBe('CONFLICT');
    expect(codeOf(await directory.revoke(actor.id, stranger.id))).toBe('NOT_FOUND');
    expect(must(await directory.isAdmin(actor.id))).toBe(true);
    expect(await audit(actor.id)).toEqual([]);
    expect(await audit(stranger.id)).toEqual([]);
  });

  /**
   * "The last admin" is a property of the whole table, which no test may count
   * (D-90) — so this one runs inside a transaction it never commits: the other
   * live admins are retired and the rule is checked on a roster of one, then all
   * of it rolls back. The store takes its database as an argument, so a
   * transaction is a valid one (the pool has one connection: nothing else may run
   * on `sql` or `db` meanwhile).
   */
  it('the last remaining admin cannot be revoked, by anyone; with two it can', async () => {
    const rollback = new Error('rollback');
    const seen: { last: string | null; other: string | null; two: boolean; audited: number } = {
      last: null,
      other: null,
      two: false,
      audited: -1,
    };
    const lone = uuidv7();
    const peer = uuidv7();
    const caller = uuidv7();
    await db
      .transaction(async (tx) => {
        const scoped = createAdminDirectory(tx as unknown as Database);
        await tx.execute(dsql`update identity.admins set deleted_at = now() where deleted_at is null`);
        await tx.execute(
          dsql`insert into identity.admins (user_id, email) values (${lone}, 'lone@example.test')`,
        );
        const only = await scoped.revoke(caller, lone);
        seen.last = codeOf(only);

        await tx.execute(
          dsql`insert into identity.admins (user_id, email) values (${peer}, 'peer@example.test')`,
        );
        const withPeer = await scoped.revoke(lone, peer);
        seen.two = withPeer.ok;
        const again = await scoped.revoke(caller, lone);
        seen.other = codeOf(again);
        const rows = (await tx.execute(
          dsql`select 1 from identity.admin_audit where target_id in (${lone}, ${peer})`,
        )) as unknown as unknown[];
        seen.audited = rows.length;
        throw rollback;
      })
      .catch((error: unknown) => {
        if (error !== rollback) throw error;
      });

    expect(seen).toEqual({ last: 'CONFLICT', other: 'CONFLICT', two: true, audited: 1 });
    expect(await adminRows(lone)).toHaveLength(0);
  });
});
