import { ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { listAdminAccounts, lockAccount, unlockAccount } from '@identity/application/admin-accounts.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import { FakeAdminAccountRepository } from '@identity/tests/unit/fakes.js';

const account = (userId: string, isAdmin = false): AdminAccount => ({
  userId,
  email: `${userId}@example.com`,
  displayName: userId,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  lockedUntil: null,
  deleted: false,
  isAdmin,
  deletion: null,
});

const setup = () => {
  const adminAccounts = new FakeAdminAccountRepository([
    account('boss', true),
    account('other', true),
    account('an'),
  ]);
  return { adminAccounts };
};

describe('lockAccount / unlockAccount (D-126)', () => {
  it('locks and unlocks an ordinary user, recording the actor and reason', async () => {
    const ports = setup();
    expect((await lockAccount(ports, { actorId: 'boss', targetId: 'an', reason: 'spam' })).ok).toBe(true);
    expect((await unlockAccount(ports, { actorId: 'boss', targetId: 'an' })).ok).toBe(true);
    expect(ports.adminAccounts.audit).toEqual([
      { action: 'lock', actorId: 'boss', targetId: 'an', reason: 'spam' },
      { action: 'unlock', actorId: 'boss', targetId: 'an', reason: null },
    ]);
  });

  it.each([
    [
      'lock',
      (p: ReturnType<typeof setup>, t: string) =>
        lockAccount(p, { actorId: 'boss', targetId: t, reason: null }),
    ],
    [
      'unlock',
      (p: ReturnType<typeof setup>, t: string) => unlockAccount(p, { actorId: 'boss', targetId: t }),
    ],
  ])('%s: yourself or another admin is CONFLICT, and nothing is written', async (_name, act) => {
    const ports = setup();
    for (const target of ['boss', 'other']) {
      const result = await act(ports, target);
      expect(result.ok ? null : result.error.code).toBe(ErrorCode.Conflict);
    }
    expect(ports.adminAccounts.audit).toEqual([]);
  });

  it.each([
    [
      'lock',
      (p: ReturnType<typeof setup>) => lockAccount(p, { actorId: 'boss', targetId: 'ghost', reason: null }),
    ],
    ['unlock', (p: ReturnType<typeof setup>) => unlockAccount(p, { actorId: 'boss', targetId: 'ghost' })],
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
