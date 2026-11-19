import { describe, expect, it } from 'vitest';
import {
  adminDeleteAccount,
  deleteMyAccount,
  recordDeletionStep,
} from '@identity/application/delete-account.js';
import { DELETION_STEPS } from '@identity/domain/account-deletion.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import type { RoleName } from '@identity/domain/role.js';
import {
  FakeAccountDeletionRepository,
  FakeAdminAccountRepository,
  FakeAdminDirectory,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';
import { clock, profile } from '@identity/tests/unit/support.js';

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

const selfSetup = (adminIds: string[] = [], superadminIds: string[] = []) => {
  const deletions = new FakeAccountDeletionRepository();
  return {
    deletions,
    ports: {
      profiles: new FakeProfileRepository([profile('an', 'An'), profile('gone', 'Gone', new Date())]),
      admins: new FakeAdminDirectory(adminIds, undefined, [], superadminIds),
      deletions,
      clock,
    },
  };
};

describe('deleteMyAccount (FR-1.10)', () => {
  it('starts the saga when the typed email is the account email, in any case', async () => {
    const { ports, deletions } = selfSetup();

    const result = await deleteMyAccount(ports, {
      userId: 'an',
      confirmEmail: ' AN@example.com ',
      reason: 'bye',
    });

    expect(result.ok).toBe(true);
    expect(deletions.sagas.get('an')).toMatchObject({ requestedBy: 'an', reason: 'bye', status: 'pending' });
    expect(deletions.events).toEqual(['an']);
    expect(deletions.audits).toEqual([]);
  });

  it('refuses a wrong email with INVALID and writes nothing', async () => {
    const { ports, deletions } = selfSetup();

    const result = await deleteMyAccount(ports, {
      userId: 'an',
      confirmEmail: 'other@example.com',
      reason: null,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
    expect(deletions.sagas.size).toBe(0);
  });

  it('refuses an admin with CONFLICT — their roles are revoked first (D-154, D-161)', async () => {
    const { ports, deletions } = selfSetup(['an']);

    const result = await deleteMyAccount(ports, {
      userId: 'an',
      confirmEmail: 'an@example.com',
      reason: null,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('CONFLICT');
    expect(deletions.sagas.size).toBe(0);
  });

  it('refuses a superadmin with SUPERADMIN_PROTECTED (D-161)', async () => {
    const { ports, deletions } = selfSetup([], ['an']);
    const result = await deleteMyAccount(ports, {
      userId: 'an',
      confirmEmail: 'an@example.com',
      reason: null,
    });
    expect(result.ok ? null : result.error.detail?.['reason']).toBe('SUPERADMIN_PROTECTED');
    expect(deletions.sagas.size).toBe(0);
  });

  it('asking again once the profile is soft-deleted returns the saga already running', async () => {
    const { ports, deletions } = selfSetup();
    await deletions.request({
      targetId: 'gone',
      requestedBy: 'gone',
      reason: null,
      auditedActorId: null,
      redrive: false,
      now: clock.now(),
    });

    const result = await deleteMyAccount(ports, { userId: 'gone', confirmEmail: 'anything', reason: null });

    expect(result.ok).toBe(true);
    expect(deletions.events).toEqual(['gone']); // not sent twice
  });

  it('an unknown profile is NOT_FOUND', async () => {
    const { ports } = selfSetup();

    const result = await deleteMyAccount(ports, {
      userId: 'nobody',
      confirmEmail: 'x@example.com',
      reason: null,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('adminDeleteAccount (FR-1.11)', () => {
  const setup = () => {
    const deletions = new FakeAccountDeletionRepository();
    const adminAccounts = new FakeAdminAccountRepository([
      account('boss', ['admin']),
      account('an'),
      account('other', ['admin']),
      account('root', ['superadmin']),
    ]);
    const admins = new FakeAdminDirectory(['boss', 'other'], undefined, [], ['root']);
    return { deletions, admins, ports: { adminAccounts, admins, deletions, clock } };
  };

  it('starts the saga as the admin and audits it', async () => {
    const { ports, deletions } = setup();

    const result = await adminDeleteAccount(ports, {
      actorId: 'boss',
      actorRoles: ['admin'],
      targetId: 'an',
      reason: 'abuse',
    });

    expect(result.ok).toBe(true);
    expect(deletions.sagas.get('an')).toMatchObject({ requestedBy: 'boss' });
    expect(deletions.audits).toEqual([{ actorId: 'boss', targetId: 'an', reason: 'abuse' }]);
  });

  it('never deletes a superadmin, whoever asks; the refusal is audited (D-161)', async () => {
    const { ports, deletions, admins } = setup();
    for (const [actorId, role] of [
      ['boss', 'admin'],
      ['root', 'superadmin'],
    ] as const) {
      const result = await adminDeleteAccount(ports, {
        actorId,
        actorRoles: [role],
        targetId: 'root',
        reason: null,
      });
      expect(result.ok ? null : result.error.detail?.['reason']).toBe('SUPERADMIN_PROTECTED');
    }
    expect(deletions.sagas.size).toBe(0);
    expect(admins.audit.map((a) => a.action)).toEqual(['refused', 'refused']);
  });

  it('never deletes yourself or another admin, and an unknown account is NOT_FOUND', async () => {
    const { ports, deletions } = setup();

    const self = await adminDeleteAccount(ports, {
      actorId: 'boss',
      actorRoles: ['admin'],
      targetId: 'boss',
      reason: null,
    });
    const admin = await adminDeleteAccount(ports, {
      actorId: 'boss',
      actorRoles: ['admin'],
      targetId: 'other',
      reason: null,
    });
    const unknown = await adminDeleteAccount(ports, {
      actorId: 'boss',
      actorRoles: ['admin'],
      targetId: 'nobody',
      reason: null,
    });

    expect([self, admin, unknown].map((r) => (r.ok ? 'ok' : r.error.code))).toEqual([
      'CONFLICT',
      'CONFLICT',
      'NOT_FOUND',
    ]);
    expect(deletions.sagas.size).toBe(0);
    expect(deletions.audits).toEqual([]);
  });

  it('sent again for a blocked saga it re-drives it: failures forgotten, AccountDeleted sent again', async () => {
    const { ports, deletions } = setup();
    await adminDeleteAccount(ports, { actorId: 'boss', actorRoles: ['admin'], targetId: 'an', reason: null });
    await recordDeletionStep(ports, { userId: 'an', step: 'media', outcome: 'failed', reason: 'x' });
    expect(deletions.sagas.get('an')?.status).toBe('blocked');

    const again = await adminDeleteAccount(ports, {
      actorId: 'boss',
      actorRoles: ['admin'],
      targetId: 'an',
      reason: null,
    });

    expect(again.ok && again.value.status).toBe('pending');
    expect(deletions.events).toEqual(['an', 'an']);
  });

  it('sent again for a finished saga changes nothing', async () => {
    const { ports, deletions } = setup();
    await adminDeleteAccount(ports, { actorId: 'boss', actorRoles: ['admin'], targetId: 'an', reason: null });
    for (const step of DELETION_STEPS) {
      await recordDeletionStep(ports, { userId: 'an', step, outcome: 'done', reason: null });
    }

    const again = await adminDeleteAccount(ports, {
      actorId: 'boss',
      actorRoles: ['admin'],
      targetId: 'an',
      reason: null,
    });

    expect(again.ok && again.value.status).toBe('completed');
    expect(deletions.events).toEqual(['an']);
  });
});

describe('recordDeletionStep (FR-1.12)', () => {
  const started = async () => {
    const deletions = new FakeAccountDeletionRepository();
    await deletions.request({
      targetId: 'an',
      requestedBy: 'an',
      reason: null,
      auditedActorId: null,
      redrive: false,
      now: clock.now(),
    });
    return { deletions, ports: { deletions, clock } };
  };

  it('the sign-in is removed only when the last step arrives — never before', async () => {
    const { ports, deletions } = await started();

    const outcomes: string[] = [];
    for (const step of DELETION_STEPS) {
      const result = await recordDeletionStep(ports, { userId: 'an', step, outcome: 'done', reason: null });
      outcomes.push(result.ok ? result.value : 'error');
      if (step !== 'media') expect(deletions.signInsRemoved).toEqual([]);
    }

    expect(outcomes).toEqual(['recorded', 'recorded', 'recorded', 'completed']);
    expect(deletions.signInsRemoved).toEqual(['an']);
    expect(deletions.sagas.get('an')?.completedAt).toEqual(clock.now());
  });

  it('a failed step blocks and never removes the sign-in', async () => {
    const { ports, deletions } = await started();
    for (const step of ['chat', 'analytics', 'notification'] as const) {
      await recordDeletionStep(ports, { userId: 'an', step, outcome: 'done', reason: null });
    }

    await recordDeletionStep(ports, { userId: 'an', step: 'media', outcome: 'failed', reason: 'S3' });

    expect(deletions.sagas.get('an')?.status).toBe('blocked');
    expect(deletions.signInsRemoved).toEqual([]);
  });

  it('is idempotent: the same report twice, and a report after completion, change nothing', async () => {
    const { ports, deletions } = await started();
    for (const step of DELETION_STEPS) {
      await recordDeletionStep(ports, { userId: 'an', step, outcome: 'done', reason: null });
    }

    const again = await recordDeletionStep(ports, {
      userId: 'an',
      step: 'chat',
      outcome: 'done',
      reason: null,
    });

    expect(again.ok && again.value).toBe('completed');
    expect(deletions.signInsRemoved).toEqual(['an']);
  });

  it('a report for an account with no saga is acknowledged and dropped', async () => {
    const { ports } = await started();

    const result = await recordDeletionStep(ports, {
      userId: 'ghost',
      step: 'chat',
      outcome: 'done',
      reason: null,
    });

    expect(result.ok && result.value).toBe('ignored');
  });

  it('a store failure is returned so the record is redelivered', async () => {
    const { ports, deletions } = await started();
    deletions.failWith = { code: 'INTERNAL', message: 'db down' };

    const result = await recordDeletionStep(ports, {
      userId: 'an',
      step: 'chat',
      outcome: 'done',
      reason: null,
    });

    expect(result.ok).toBe(false);
  });
});
