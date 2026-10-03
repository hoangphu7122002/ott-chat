import { describe, expect, it } from 'vitest';
import { createAdminDirectory } from '@identity/adapters/outbound/store/admin-directory.js';
import { createTestProfile, db, sql } from './support.js';

const directory = createAdminDirectory(db);

const isAdmin = async (userId: string): Promise<boolean> => {
  const result = await directory.isAdmin(userId);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

describe('the admin directory (D-125)', () => {
  it('a live row is an admin', async () => {
    const { id, email } = await createTestProfile();
    await sql`insert into identity.admins (user_id, email) values (${id}, ${email})`;
    expect(await isAdmin(id)).toBe(true);
  });

  it('a soft-deleted row is not', async () => {
    const { id, email } = await createTestProfile();
    await sql`insert into identity.admins (user_id, email, deleted_at) values (${id}, ${email}, now())`;
    expect(await isAdmin(id)).toBe(false);
  });

  it('no row is not', async () => {
    const { id } = await createTestProfile();
    expect(await isAdmin(id)).toBe(false);
  });
});
