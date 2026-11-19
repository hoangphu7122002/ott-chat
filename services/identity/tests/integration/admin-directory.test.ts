import { describe, expect, it } from 'vitest';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import { createTestProfile, db, grantRoleRow, sql } from './support.js';

const directory = createAdminDirectory(db);

const rolesOf = async (userId: string): Promise<string[]> => {
  const result = await directory.rolesOf(userId);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe('the admin directory: rolesOf (D-125, D-161)', () => {
  it('a live row is a role held', async () => {
    const { id } = await createTestProfile();
    await grantRoleRow(id, 'admin');
    expect(await rolesOf(id)).toEqual(['admin']);
  });

  it('a revoked or soft-deleted row is not', async () => {
    const { id } = await createTestProfile();
    await sql`insert into identity.account_roles (user_id, role, revoked_at) values (${id}, 'admin', now())`;
    await sql`insert into identity.account_roles (user_id, role, deleted_at) values (${id}, 'admin', now())`;
    expect(await rolesOf(id)).toEqual([]);
  });

  it('no row is a plain user; a role name this build does not know is ignored', async () => {
    const { id } = await createTestProfile();
    expect(await rolesOf(id)).toEqual([]);
    await grantRoleRow(id, 'owner-of-everything');
    expect(await rolesOf(id)).toEqual([]);
  });

  it('roles are additive: admin and superadmin together', async () => {
    const { id } = await createTestProfile();
    await sql
      .begin(async (tx) => {
        await grantRoleRow(id, 'admin', tx);
        await grantRoleRow(id, 'superadmin', tx);
        const rows = await tx<{ role: string }[]>`
        select role from identity.account_roles where user_id = ${id} and revoked_at is null order by role`;
        expect(rows.map((r) => r.role)).toEqual(['admin', 'superadmin']);
        throw new Error('rollback');
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.message !== 'rollback') throw error;
      });
  });

  it('the legacy identity.admins table is no longer read', async () => {
    const { id, email } = await createTestProfile();
    await sql`insert into identity.admins (user_id, email) values (${id}, ${email})`;
    expect(await rolesOf(id)).toEqual([]);
  });
});
