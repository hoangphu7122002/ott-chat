import { uuidv7 } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import type { RoleAuditPage } from '@identity/domain/admin-audit.js';
import { createTestProfile, db, grantRoleRow, softDeleteProfile, sql } from './support.js';

const directory = createAdminDirectory(db);
const ROOT = ['superadmin'] as const;

const must = <T>(result: { ok: true; value: T } | { ok: false; error: { message: string } }): T => {
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const failure = (result: {
  ok: boolean;
  error?: { code: string; detail?: Record<string, unknown> };
}): [string, unknown] | null =>
  result.ok ? null : [result.error?.code ?? '', result.error?.detail?.['reason']];

const audit = (targetId: string) =>
  sql<{ actor_id: string; action: string; role: string | null; reason: string | null }[]>`
    select actor_id, action, role, reason from identity.admin_audit
    where target_id = ${targetId} order by created_at, id`;

const roleRows = (userId: string) =>
  sql<{ role: string; live: boolean; granted_by: string | null }[]>`
    select role, revoked_at is null and deleted_at is null as live, granted_by
    from identity.account_roles where user_id = ${userId} order by granted_at, id`;

const events = (userId: string) =>
  sql<{ is_admin: boolean }[]>`
    select (payload->>'isAdmin')::boolean as is_admin from identity.outbox
    where type = 'AdminChanged' and payload->>'userId' = ${userId} order by occurred_at`;

const rolesOf = async (userId: string) => must(await directory.rolesOf(userId));

/** A committed superadmin (operator-written, D-161). Never removed: the guard keeps them. */
const seedSuperadmin = async () => {
  const profile = await createTestProfile();
  await grantRoleRow(profile.id, 'superadmin');
  return profile;
};

const seedAdmin = async () => {
  const profile = await createTestProfile();
  await grantRoleRow(profile.id, 'admin');
  return profile;
};

describe('the admin directory: grant (D-154, D-161)', () => {
  it('a superadmin grants admin by email; audited with the role, granted_by kept, AdminChanged(true) queued', async () => {
    const root = await seedSuperadmin();
    const target = await createTestProfile({ displayName: 'Grace Hopper' });

    const granted = must(
      await directory.grant({ actorId: root.id, actorRoles: ROOT, role: 'admin', email: target.email }),
    );
    expect(granted.alreadyAdmin).toBe(false);
    expect(granted.admin).toMatchObject({
      userId: target.id,
      email: target.email,
      displayName: 'Grace Hopper',
      grantedByEmail: root.email,
      roles: [{ role: 'admin', grantedByEmail: root.email }],
    });
    expect(await rolesOf(target.id)).toEqual(['admin']);
    expect(await roleRows(target.id)).toEqual([{ role: 'admin', live: true, granted_by: root.id }]);
    expect(await audit(target.id)).toEqual([
      { actor_id: root.id, action: 'grant_role', role: 'admin', reason: null },
    ]);
    expect((await events(target.id)).map((e) => e.is_admin)).toEqual([true]);
  });

  it('matches the email case-insensitively against what the account stored', async () => {
    const root = await seedSuperadmin();
    const target = await createTestProfile();
    await sql`update auth.users set email = ${target.email.toUpperCase()} where id = ${target.id}`;
    const granted = must(
      await directory.grant({ actorId: root.id, actorRoles: ROOT, role: 'admin', email: target.email }),
    );
    expect(granted.admin.userId).toBe(target.id);
  });

  it('is idempotent: a second grant writes no row, no audit, no event', async () => {
    const root = await seedSuperadmin();
    const target = await createTestProfile();
    const input = { actorId: root.id, actorRoles: ROOT, role: 'admin' as const, email: target.email };
    must(await directory.grant(input));
    expect(must(await directory.grant(input)).alreadyAdmin).toBe(true);
    expect(await roleRows(target.id)).toHaveLength(1);
    expect(await audit(target.id)).toHaveLength(1);
    expect(await events(target.id)).toHaveLength(1);
  });

  it('NOT_FOUND for an unknown email or a soft-deleted account; nothing written', async () => {
    const root = await seedSuperadmin();
    const gone = await createTestProfile();
    await softDeleteProfile(gone.id);
    const unknown = `nobody-${uuidv7()}@example.test`;
    expect(
      failure(
        await directory.grant({ actorId: root.id, actorRoles: ROOT, role: 'admin', email: unknown }),
      )?.[0],
    ).toBe('NOT_FOUND');
    expect(
      failure(
        await directory.grant({ actorId: root.id, actorRoles: ROOT, role: 'admin', email: gone.email }),
      )?.[0],
    ).toBe('NOT_FOUND');
    expect(await roleRows(gone.id)).toEqual([]);
  });

  it('a superadmin target: 409 SUPERADMIN_PROTECTED, a refused audit row, no role row', async () => {
    const root = await seedSuperadmin();
    const other = await seedSuperadmin();
    const result = await directory.grant({
      actorId: root.id,
      actorRoles: ROOT,
      role: 'admin',
      email: other.email,
    });
    expect(failure(result)).toEqual(['CONFLICT', 'SUPERADMIN_PROTECTED']);
    expect(await audit(other.id)).toEqual([
      { actor_id: root.id, action: 'refused', role: 'admin', reason: 'grant_role:admin' },
    ]);
    expect((await roleRows(other.id)).map((r) => r.role)).toEqual(['superadmin']);
  });

  it('an admin may not grant (no roles.manage), and nobody may grant superadmin', async () => {
    const admin = await seedAdmin();
    const root = await seedSuperadmin();
    const target = await createTestProfile();
    expect(
      failure(
        await directory.grant({
          actorId: admin.id,
          actorRoles: ['admin'],
          role: 'admin',
          email: target.email,
        }),
      ),
    ).toEqual(['FORBIDDEN', 'ROLE_NOT_MANAGEABLE']);
    expect(
      failure(
        await directory.grant({
          actorId: root.id,
          actorRoles: ROOT,
          role: 'superadmin',
          email: target.email,
        }),
      ),
    ).toEqual(['FORBIDDEN', 'ROLE_NOT_MANAGEABLE']);
    expect(await roleRows(target.id)).toEqual([]);
    expect(await audit(target.id)).toEqual([]);
  });
});

describe('the admin directory: revoke, setRoles, list (D-161)', () => {
  it('revoke ends the grant (revoked_at), audits it, queues AdminChanged(false); the row stays as history', async () => {
    const root = await seedSuperadmin();
    const target = await seedAdmin();
    must(await directory.revoke({ actorId: root.id, actorRoles: ROOT, role: 'admin', targetId: target.id }));
    expect(await rolesOf(target.id)).toEqual([]);
    expect(await roleRows(target.id)).toEqual([{ role: 'admin', live: false, granted_by: null }]);
    expect(await audit(target.id)).toEqual([
      { actor_id: root.id, action: 'revoke_role', role: 'admin', reason: null },
    ]);
    expect((await events(target.id)).map((e) => e.is_admin)).toEqual([true, false]);
  });

  it('re-granting after a revoke adds a new row: the table is the history', async () => {
    const root = await seedSuperadmin();
    const target = await seedAdmin();
    must(await directory.revoke({ actorId: root.id, actorRoles: ROOT, role: 'admin', targetId: target.id }));
    must(await directory.grant({ actorId: root.id, actorRoles: ROOT, role: 'admin', email: target.email }));
    expect((await roleRows(target.id)).map((r) => r.live)).toEqual([false, true]);
    expect((await events(target.id)).map((e) => e.is_admin)).toEqual([true, false, true]);
  });

  it('revoke refuses a superadmin (themself included) with a refused audit; NOT_FOUND without the role', async () => {
    const root = await seedSuperadmin();
    const stranger = await createTestProfile();
    const self = await directory.revoke({
      actorId: root.id,
      actorRoles: ROOT,
      role: 'superadmin',
      targetId: root.id,
    });
    expect(failure(self)).toEqual(['FORBIDDEN', 'ROLE_NOT_MANAGEABLE']);
    const adminOfRoot = await directory.revoke({
      actorId: root.id,
      actorRoles: ROOT,
      role: 'admin',
      targetId: root.id,
    });
    expect(failure(adminOfRoot)).toEqual(['CONFLICT', 'SUPERADMIN_PROTECTED']);
    expect((await audit(root.id)).map((a) => a.action)).toEqual(['refused']);
    expect(await rolesOf(root.id)).toEqual(['superadmin']);
    expect(
      failure(
        await directory.revoke({ actorId: root.id, actorRoles: ROOT, role: 'admin', targetId: stranger.id }),
      )?.[0],
    ).toBe('NOT_FOUND');
  });

  it('setRoles grants and revokes the difference, each audited; [] removes every manageable role', async () => {
    const root = await seedSuperadmin();
    const target = await createTestProfile();
    const added = must(
      await directory.setRoles({ actorId: root.id, actorRoles: ROOT, targetId: target.id, roles: ['admin'] }),
    );
    expect(added?.roles.map((r) => r.role)).toEqual(['admin']);
    const same = must(
      await directory.setRoles({ actorId: root.id, actorRoles: ROOT, targetId: target.id, roles: ['admin'] }),
    );
    expect(same?.userId).toBe(target.id);
    expect(
      must(await directory.setRoles({ actorId: root.id, actorRoles: ROOT, targetId: target.id, roles: [] })),
    ).toBeNull();
    expect((await audit(target.id)).map((a) => [a.action, a.role])).toEqual([
      ['grant_role', 'admin'],
      ['revoke_role', 'admin'],
    ]);
  });

  it('setRoles refuses a superadmin target and a deleted account', async () => {
    const root = await seedSuperadmin();
    const other = await seedSuperadmin();
    const gone = await createTestProfile();
    await softDeleteProfile(gone.id);
    expect(
      failure(
        await directory.setRoles({
          actorId: root.id,
          actorRoles: ROOT,
          targetId: other.id,
          roles: ['admin'],
        }),
      ),
    ).toEqual(['CONFLICT', 'SUPERADMIN_PROTECTED']);
    expect((await audit(other.id)).map((a) => a.action)).toEqual(['refused']);
    expect(
      failure(
        await directory.setRoles({ actorId: root.id, actorRoles: ROOT, targetId: gone.id, roles: ['admin'] }),
      )?.[0],
    ).toBe('NOT_FOUND');
  });

  it('list carries each person with their live grants and who granted them', async () => {
    const root = await seedSuperadmin();
    const kept = await createTestProfile();
    const dropped = await seedAdmin();
    must(await directory.grant({ actorId: root.id, actorRoles: ROOT, role: 'admin', email: kept.email }));
    must(await directory.revoke({ actorId: root.id, actorRoles: ROOT, role: 'admin', targetId: dropped.id }));
    const listed = must(await directory.list());
    const byId = new Map(listed.map((a) => [a.userId, a]));
    expect(byId.get(root.id)?.roles).toMatchObject([{ role: 'superadmin', grantedByEmail: null }]);
    expect(byId.get(kept.id)?.roles).toMatchObject([{ role: 'admin', grantedByEmail: root.email }]);
    expect(byId.has(dropped.id)).toBe(false);
  });
});

describe('the role audit view (D-161)', () => {
  it('pages newest first with a cursor; every row of this test is reached once, in order', async () => {
    const root = await seedSuperadmin();
    const target = await createTestProfile();
    const input = { actorId: root.id, actorRoles: ROOT, role: 'admin' as const };
    must(await directory.grant({ ...input, email: target.email }));
    must(await directory.revoke({ ...input, targetId: target.id }));
    must(await directory.grant({ ...input, email: target.email }));

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 1000; page += 1) {
      const result: RoleAuditPage = must(await directory.roleAudit(2, cursor));
      expect(result.items.length).toBeLessThanOrEqual(2);
      for (const item of result.items) {
        if (item.targetId === target.id) {
          expect(item).toMatchObject({ actorEmail: root.email, targetEmail: target.email, role: 'admin' });
          seen.push(item.action);
        }
      }
      if (seen.length === 3 || result.nextCursor === null) break;
      cursor = result.nextCursor;
    }
    expect(seen).toEqual(['grant_role', 'revoke_role', 'grant_role']);
  });

  it('a malformed cursor is INVALID', async () => {
    expect(failure(await directory.roleAudit(10, 'not-a-cursor'))?.[0]).toBe('INVALID');
  });
});
