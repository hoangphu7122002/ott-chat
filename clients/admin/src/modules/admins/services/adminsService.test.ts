import { describe, expect, it } from 'vitest';
import { MOCK_ADMIN_USER_ID } from '@admin/modules/auth/services/adminService';
import { createMockAdminsService, seedAdmins } from './adminsService';

const NOW = new Date('2026-11-18T12:00:00Z');
const make = () => createMockAdminsService(seedAdmins(NOW), { now: () => NOW });

const ids = async (service: ReturnType<typeof make>) => {
  const listed = await service.list();
  if (!listed.ok) throw new Error('list failed');
  return listed.value.items.map((a) => a.userId);
};

const status = (result: { ok: boolean; error?: { status?: number } }) =>
  result.ok ? 200 : result.error?.status;

describe('mock admins: grant', () => {
  it('grants an existing account found by email, in any case, and records who granted it', async () => {
    const service = make();
    const result = await service.grant('  AN.Nguyen@Example.test ');
    expect(result.ok && result.value).toMatchObject({
      admin: { userId: 'mock-user-001', grantedByEmail: 'admin@example.test', since: NOW.toISOString() },
      alreadyAdmin: false,
    });
    expect(await ids(service)).toContain('mock-user-001');
  });

  it('is idempotent: an admin already is one, and the list does not grow', async () => {
    const service = make();
    const before = await ids(service);
    const result = await service.grant('admin2@example.test');
    expect(result.ok && result.value.alreadyAdmin).toBe(true);
    expect(await ids(service)).toEqual(before);
  });

  it('404 when no account has the email, 400 when it is not an address; nothing is created', async () => {
    const service = make();
    const before = await ids(service);
    expect(status(await service.grant('nobody@example.test'))).toBe(404);
    expect(status(await service.grant('nope'))).toBe(400);
    expect(await ids(service)).toEqual(before);
  });
});

describe('mock admins: revoke', () => {
  it('revokes another admin', async () => {
    const service = make();
    expect(status(await service.revoke('mock-admin-2'))).toBe(200);
    expect(await ids(service)).toEqual([MOCK_ADMIN_USER_ID]);
  });

  it('409 for yourself, even with others around; the list is unchanged', async () => {
    const service = make();
    expect(status(await service.revoke(MOCK_ADMIN_USER_ID))).toBe(409);
    expect(await ids(service)).toHaveLength(2);
  });

  it('409 for the last admin; 404 for someone who is no admin', async () => {
    const service = createMockAdminsService([seedAdmins(NOW)[1]!], { myUserId: MOCK_ADMIN_USER_ID });
    expect(status(await service.revoke('mock-admin-2'))).toBe(409);
    expect(status(await service.revoke('mock-user-001'))).toBe(404);
  });
});
