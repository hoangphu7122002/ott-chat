import { ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { listAdminAccounts, lockAccount, unlockAccount } from '@identity/application/admin-accounts.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import type { RoleName } from '@identity/domain/role.js';
import { FakeAdminAccountRepository, FakeAdminDirectory } from '@identity/tests/unit/fakes.js';

const account = (userId: string, roles: RoleName[] = []): AdminAccount => ({
  userId,
  email: `${userId}@example.com`,
  displayName: userId,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  lockedUntil: null,
  deleted: false,
  isAdmin: roles.length > 0,
  roles,
  deletion: null,
});

const setup = () => {
  const adminAccounts = new FakeAdminAccountRepository([
    account('boss', ['admin']),
    account('other', ['admin']),
    account('root', ['superadmin']),
    account('an'),
  ]);
  const admins = new FakeAdminDirectory(['boss', 'other'], undefined, [], ['root']);
  return { adminAccounts, admins };
};

const ADMIN: RoleName[] = ['admin'];
const SUPER: RoleName[] = ['superadmin'];
const reasonOf = (r: { ok: boolean; error?: { detail?: Record<string, unknown> } }) =>
  r.ok ? null : (r.error?.detail?.['reason'] ?? null);

describe('lockAccount / unlockAccount (D-126, D-161)', () => {
  it('locks and unlocks an ordinary user, recording the actor and reason', async () => {
    const ports = setup();
    const actor = { actorId: 'boss', actorRoles: ADMIN };
    expect((await lockAccount(ports, { ...actor, targetId: 'an', reason: 'spam' })).ok).toBe(true);
    expect((await unlockAccount(ports, { ...actor, targetId: 'an' })).ok).toBe(true);
    expect(ports.adminAccounts.audit).toEqual([
      { action: 'lock', actorId: 'boss', targetId: 'an', reason: 'spam' },
      { action: 'unlock', actorId: 'boss', targetId: 'an', reason: null },
    ]);
  });

  it.each([
    [
      'lock',
      (p: ReturnType<typeof setup>, actorId: string, actorRoles: RoleName[], t: string) =>
        lockAccount(p, { actorId, actorRoles, targetId: t, reason: null }),
    ],
    [
      'unlock',
      (p: ReturnType<typeof setup>, actorId: string, actorRoles: RoleName[], t: string) =>
        unlockAccount(p, { actorId, actorRoles, targetId: t }),
    ],
  ])('%s: yourself or another admin is CONFLICT, and nothing is written', async (_name, act) => {
    const ports = setup();
    for (const target of ['boss', 'other']) {
      const result = await act(ports, 'boss', ADMIN, target);
      expect(result.ok ? null : result.error.code).toBe(ErrorCode.Conflict);
    }
    // A superadmin may not lock an admin either: revoke the role first.
    const byRoot = await act(ports, 'root', SUPER, 'boss');
    expect(reasonOf(byRoot)).toBe('HOLDS_ROLE');
    expect(ports.adminAccounts.audit).toEqual([]);
  });

  it.each([
    [
      'lock',
      (p: ReturnType<typeof setup>, actorId: string, actorRoles: RoleName[]) =>
        lockAccount(p, { actorId, actorRoles, targetId: 'root', reason: null }),
    ],
    [
      'unlock',
      (p: ReturnType<typeof setup>, actorId: string, actorRoles: RoleName[]) =>
        unlockAccount(p, { actorId, actorRoles, targetId: 'root' }),
    ],
  ])(
    '%s: a superadmin is SUPERADMIN_PROTECTED for anyone, themself included; audited as refused',
    async (_n, act) => {
      const ports = setup();
      expect(reasonOf(await act(ports, 'boss', ADMIN))).toBe('SUPERADMIN_PROTECTED');
      expect(reasonOf(await act(ports, 'root', SUPER))).toBe('SUPERADMIN_PROTECTED');
      expect(ports.adminAccounts.audit).toEqual([]);
      expect(ports.admins.audit.map((a) => [a.action, a.actorId, a.targetId])).toEqual([
        ['refused', 'boss', 'root'],
        ['refused', 'root', 'root'],
      ]);
    },
  );

  it('FORBIDDEN without accounts.lock (a plain user)', async () => {
    const ports = setup();
    const result = await lockAccount(ports, {
      actorId: 'an',
      actorRoles: [],
      targetId: 'other',
      reason: null,
    });
    expect(result.ok ? null : result.error.code).toBe(ErrorCode.Forbidden);
  });

  it.each([
    [
      'lock',
      (p: ReturnType<typeof setup>) =>
        lockAccount(p, { actorId: 'boss', actorRoles: ADMIN, targetId: 'ghost', reason: null }),
    ],
    [
      'unlock',
      (p: ReturnType<typeof setup>) =>
        unlockAccount(p, { actorId: 'boss', actorRoles: ADMIN, targetId: 'ghost' }),
    ],
  ])('%s: an unknown user is NOT_FOUND', async (_name, act) => {
    const ports = setup();
    const result = await act(ports);
    expect(result.ok ? null : result.error.code).toBe(ErrorCode.NotFound);
    expect(ports.adminAccounts.audit).toEqual([]);
  });
});

describe('listAdminAccounts', () => {
  it('passes q, limit and cursor through', async () => {
    const ports = setup();
    const result = await listAdminAccounts(ports, { q: 'an', limit: 2, cursor: 'c' });
    expect(result.ok && result.value.items).toHaveLength(2);
    expect(ports.adminAccounts.lastList).toEqual({ q: 'an', limit: 2, cursor: 'c' });
  });
});
