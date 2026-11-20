import { makePushPorts } from '@notification/tests/unit/push-fakes.js';
import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { handleAccountDeleted } from '@notification/application/handle-account-deleted.js';
import { processRecord } from '@notification/adapters/inbound/sqs/handlers.js';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { FakeAccountErasure, RecordingStepReporter } from '@notification/tests/unit/erasure-fakes.js';
import { FakeEventStore, FakeNotificationRepository } from '@notification/tests/unit/fakes.js';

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

describe('handleAccountDeleted — notification (D-147)', () => {
  it('erases what is addressed to the user, then reports the notification step done', async () => {
    const { ports, erasure, reporter } = setup();

    const result = await handleAccountDeleted(ports, event, 1);

    expect(result.ok).toBe(true);
    expect(erasure.erased).toEqual([{ recipientId: 'gone', now: NOW }]);
    expect(reporter.reports).toEqual([
      expect.objectContaining({ step: 'notification', outcome: 'done', userId: 'gone', reason: null }),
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
    expect(reporter.reports).toEqual([expect.objectContaining({ step: 'notification', outcome: 'failed' })]);
  });

  it('a failed report fails the record so the erasure and the report run again', async () => {
    const { ports, reporter } = setup();
    reporter.failWith = { code: 'INTERNAL', message: 'sns down' };

    expect((await handleAccountDeleted(ports, event, 1)).ok).toBe(false);
  });
});

describe('processRecord routes AccountDeleted (D-147)', () => {
  const deps = () => {
    const { ports } = setup();
    const events = new FakeEventStore();
    return {
      events,
      notifications: new FakeNotificationRepository(),
      clock: fixedClock(NOW),
      deletion: ports,
      push: makePushPorts(events, fixedClock(NOW)),
    };
  };

  it('to the erasure, passing the delivery attempt through', async () => {
    const d = deps();
    const body = JSON.stringify(event);

    expect((await processRecord(d, body, 1)).ok).toBe(true);
    expect((d.deletion.erasure as FakeAccountErasure).erased).toHaveLength(1);
  });

  it('a body without a userId is a failure, not an erasure of nobody', async () => {
    const d = deps();
    const body = JSON.stringify({ type: 'AccountDeleted', eventId: 'e', occurredAt: 'x' });

    expect((await processRecord(d, body)).ok).toBe(false);
    expect((d.deletion.erasure as FakeAccountErasure).erased).toHaveLength(0);
  });
});
