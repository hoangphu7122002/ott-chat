import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { handleAccountDeleted } from '@analytics/application/handle-account-deleted.js';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { FakeAccountErasure, RecordingStepReporter } from '@analytics/tests/unit/erasure-fakes.js';

const NOW = new Date('2026-02-01T00:00:00.000Z');
const event = {
  type: 'AccountDeleted' as const,
  eventId: 'e1',
  occurredAt: NOW.toISOString(),
  userId: 'gone',
};

const setup = () => {
  const erasure = new FakeAccountErasure();
  const reporter = new RecordingStepReporter();
  return { erasure, reporter, ports: { erasure, reporter, clock: fixedClock(NOW) } };
};

describe('handleAccountDeleted — analytics (D-147)', () => {
  it('erases the user, then reports the analytics step done', async () => {
    const { ports, erasure, reporter } = setup();

    const result = await handleAccountDeleted(ports, event, 1);

    expect(result.ok).toBe(true);
    expect(erasure.erased).toEqual([{ userId: 'gone', now: NOW }]);
    expect(reporter.reports).toEqual([
      expect.objectContaining({ step: 'analytics', outcome: 'done', userId: 'gone', reason: null }),
    ]);
  });

  it('a failure before the last attempt reports nothing — SQS will redeliver', async () => {
    const { ports, erasure, reporter } = setup();
    erasure.failWith = { code: 'INTERNAL', message: 'db down' };

    const result = await handleAccountDeleted(ports, event, LAST_DELIVERY_ATTEMPT - 1);

    expect(result.ok).toBe(false);
    expect(reporter.reports).toEqual([]);
  });

  it('on the last attempt the failure is reported, so an admin sees which step is stuck', async () => {
    const { ports, erasure, reporter } = setup();
    erasure.failWith = { code: 'INTERNAL', message: 'db down' };

    const result = await handleAccountDeleted(ports, event, LAST_DELIVERY_ATTEMPT);

    expect(result.ok).toBe(false);
    expect(reporter.reports).toEqual([expect.objectContaining({ step: 'analytics', outcome: 'failed' })]);
    expect(reporter.reports[0]?.reason).toContain('db down');
  });

  it('a failed report fails the record so the erasure and the report run again', async () => {
    const { ports, reporter } = setup();
    reporter.failWith = { code: 'INTERNAL', message: 'sns down' };

    expect((await handleAccountDeleted(ports, event, 1)).ok).toBe(false);
  });
});
