import { describe, expect, it } from 'vitest';
import { ACCOUNT_DELETION_STEPS } from '@identity/contract/api/account-deletion.js';
import {
  allStepsDone,
  anonymisedEmail,
  applyStepReport,
  blockedReason,
  confirmEmailMatches,
  DELETION_STEPS,
  progressStatus,
  redrive,
  stepStates,
  type AccountDeletion,
} from '@identity/domain/account-deletion.js';

const saga = (overrides: Partial<AccountDeletion> = {}): AccountDeletion => ({
  userId: 'u1',
  requestedBy: 'u1',
  reason: null,
  status: 'pending',
  stepsDone: [],
  stepsFailed: {},
  requestedAt: new Date('2026-01-01T00:00:00.000Z'),
  completedAt: null,
  ...overrides,
});

describe('the deletion steps', () => {
  it('are the contract steps — the domain copy cannot drift from what consumers report', () => {
    expect([...DELETION_STEPS]).toEqual([...ACCOUNT_DELETION_STEPS]);
  });
});

describe('confirmEmailMatches (FR-1.10)', () => {
  it('ignores case and surrounding spaces', () => {
    expect(confirmEmailMatches('  An@Example.com ', 'an@example.com')).toBe(true);
  });

  it('refuses any other address, a prefix, or nothing', () => {
    expect(confirmEmailMatches('binh@example.com', 'an@example.com')).toBe(false);
    expect(confirmEmailMatches('an@example.co', 'an@example.com')).toBe(false);
    expect(confirmEmailMatches('', 'an@example.com')).toBe(false);
  });
});

describe('anonymisedEmail', () => {
  it('is unique per user and can never be delivered to', () => {
    expect(anonymisedEmail('a')).not.toBe(anonymisedEmail('b'));
    expect(anonymisedEmail('a').endsWith('.invalid')).toBe(true);
  });
});

describe('applyStepReport (FR-1.12)', () => {
  it('a done step is recorded once, and moves the saga to in_progress', () => {
    const once = applyStepReport(saga(), 'chat', 'done', null);
    const twice = applyStepReport(once, 'chat', 'done', null);

    expect(once.stepsDone).toEqual(['chat']);
    expect(twice.stepsDone).toEqual(['chat']);
    expect(twice.status).toBe('in_progress');
  });

  it('a failed step blocks the saga and keeps its reason', () => {
    const next = applyStepReport(saga(), 'media', 'failed', 'S3 said no');

    expect(next.status).toBe('blocked');
    expect(next.stepsFailed).toEqual({ media: 'S3 said no' });
    expect(blockedReason(next)).toBe('media: S3 said no');
  });

  it('a later done replaces an earlier failure — a retry that worked', () => {
    const failed = applyStepReport(saga(), 'media', 'failed', 'S3 said no');
    const retried = applyStepReport(failed, 'media', 'done', null);

    expect(retried.stepsFailed).toEqual({});
    expect(retried.stepsDone).toEqual(['media']);
    expect(retried.status).toBe('in_progress');
  });

  it('a failure arriving after the step is done does not undo it', () => {
    const done = applyStepReport(saga(), 'chat', 'done', null);
    const late = applyStepReport(done, 'chat', 'failed', 'stale');

    expect(late.stepsDone).toEqual(['chat']);
    expect(late.stepsFailed).toEqual({});
  });

  it('a completed saga ignores every report', () => {
    const completed = saga({ status: 'completed', stepsDone: [...DELETION_STEPS] });

    expect(applyStepReport(completed, 'chat', 'failed', 'x')).toBe(completed);
  });

  it('an empty failure reason is still a reason', () => {
    expect(applyStepReport(saga(), 'chat', 'failed', '').stepsFailed).toEqual({ chat: 'failed' });
  });
});

describe('stepStates, allStepsDone, progressStatus', () => {
  it('names every step: pending, done or failed', () => {
    const s = saga({ stepsDone: ['chat'], stepsFailed: { media: 'x' } });

    expect(stepStates(s)).toEqual({
      chat: 'done',
      analytics: 'pending',
      notification: 'pending',
      media: 'failed',
    });
  });

  it('only all four done is done', () => {
    expect(allStepsDone({ stepsDone: ['chat', 'analytics', 'notification'] })).toBe(false);
    expect(allStepsDone({ stepsDone: [...DELETION_STEPS] })).toBe(true);
  });

  it('progress is pending, in_progress or blocked — never completed', () => {
    expect(progressStatus({ stepsDone: [], stepsFailed: {} })).toBe('pending');
    expect(progressStatus({ stepsDone: ['chat'], stepsFailed: {} })).toBe('in_progress');
    expect(progressStatus({ stepsDone: ['chat'], stepsFailed: { media: 'x' } })).toBe('blocked');
  });
});

describe('redrive', () => {
  it('forgets failures but keeps what is done', () => {
    const blocked = saga({ status: 'blocked', stepsDone: ['chat'], stepsFailed: { media: 'x' } });
    const driven = redrive(blocked);

    expect(driven.stepsFailed).toEqual({});
    expect(driven.stepsDone).toEqual(['chat']);
    expect(driven.status).toBe('in_progress');
  });

  it('leaves a completed saga as it is', () => {
    const completed = saga({ status: 'completed' });

    expect(redrive(completed)).toBe(completed);
  });
});
