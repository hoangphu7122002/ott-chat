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

const outcome = (result: { ok: boolean; error?: { status?: number; reason?: string } }) =>
  result.ok ? [200] : [result.error?.status, result.error?.reason];

const auditActions = async (service: ReturnType<typeof make>) => {
  const page = await service.roleAudit(null, 50);
  if (!page.ok) throw new Error('audit failed');
  return page.value.items.map((a) => [a.action, a.targetId]);
};

describe('mock admins: grant', () => {
  it('grants an existing account found by email, in any case, and records who granted it', async () => {
    const service = make();
    const result = await service.grant('  AN.Nguyen@Example.test ');
    expect(result.ok && result.value).toMatchObject({
      admin: {
        userId: 'mock-user-001',
        grantedByEmail: 'admin@example.test',
        roles: [{ role: 'admin', since: NOW.toISOString() }],
      },
      alreadyAdmin: false,
    });
    expect(await ids(service)).toContain('mock-user-001');
    expect(await auditActions(service)).toEqual([['grant_role', 'mock-user-001']]);
  });

  it('is idempotent: an admin already is one, and the list does not grow', async () => {
    const service = make();
    const before = await ids(service);
    const result = await service.grant('admin2@example.test');
    expect(result.ok && result.value.alreadyAdmin).toBe(true);
    expect(await ids(service)).toEqual(before);
  });

  it('404 no account, 400 not an address, 409 SUPERADMIN_PROTECTED a superadmin (audited)', async () => {
    const service = make();
    const before = await ids(service);
    expect(outcome(await service.grant('nobody@example.test'))).toEqual([404, undefined]);
    expect(outcome(await service.grant('nope'))).toEqual([400, undefined]);
    expect(outcome(await service.grant('root2@example.test'))).toEqual([409, 'SUPERADMIN_PROTECTED']);
    expect(await ids(service)).toEqual(before);
    expect(await auditActions(service)).toEqual([['refused', 'mock-root-2']]);
  });
});

describe('mock admins: remove and edit', () => {
  it('removes another admin: the role ends, audited', async () => {
    const service = make();
    expect(outcome(await service.revoke('mock-admin-2'))).toEqual([200]);
    expect(await ids(service)).toEqual([MOCK_ADMIN_USER_ID, 'mock-root-2']);
    expect(await auditActions(service)).toEqual([['revoke_role', 'mock-admin-2']]);
  });

  it('never a superadmin (yourself included); 404 for someone who holds no role', async () => {
    const service = make();
    expect(outcome(await service.revoke(MOCK_ADMIN_USER_ID))).toEqual([409, 'SUPERADMIN_PROTECTED']);
    expect(outcome(await service.revoke('mock-root-2'))).toEqual([409, 'SUPERADMIN_PROTECTED']);
    expect(outcome(await service.revoke('mock-user-001'))).toEqual([404, undefined]);
    expect(await ids(service)).toHaveLength(3);
  });

  it('setRoles grants and removes admin; refuses superadmin in the list and a superadmin target', async () => {
    const service = make();
    const added = await service.setRoles('mock-user-002', ['admin']);
    expect(added.ok && added.value.admin?.userId).toBe('mock-user-002');
    const removed = await service.setRoles('mock-user-002', []);
    expect(removed.ok && removed.value.admin).toBeNull();
    expect(outcome(await service.setRoles('mock-user-002', ['superadmin']))).toEqual([
      403,
      'ROLE_NOT_MANAGEABLE',
    ]);
    expect(outcome(await service.setRoles('mock-root-2', []))).toEqual([409, 'SUPERADMIN_PROTECTED']);
  });
});

describe('mock admins: role audit', () => {
  it('pages newest first with a cursor', async () => {
    const service = make();
    await service.grant('an.nguyen@example.test');
    await service.grant('binh.tran@example.test');
    await service.revoke('mock-user-001');
    const first = await service.roleAudit(null, 2);
    if (!first.ok) throw new Error('audit failed');
    expect(first.value.items.map((a) => a.action)).toEqual(['revoke_role', 'grant_role']);
    const second = await service.roleAudit(first.value.nextCursor, 2);
    expect(second.ok && second.value).toMatchObject({
      items: [{ targetId: 'mock-user-001' }],
      nextCursor: null,
    });
  });
});
