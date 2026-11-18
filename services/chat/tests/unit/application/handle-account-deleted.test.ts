import { describe, expect, it } from 'vitest';
import { handleAccountDeleted } from '@chat/application/handle-account-deleted.js';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { FakeAccountErasureStore, RecordingStepReporter } from '@chat/tests/unit/erasure-fakes.js';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  groupChangePorts,
} from '@chat/tests/unit/fakes.js';

const event = {
  type: 'AccountDeleted' as const,
  eventId: 'e1',
  occurredAt: '2026-02-01T00:00:00.000Z',
  userId: 'gone',
};

const setup = () => {
  const conversations = new FakeConversationRepository();
  const memberships = new FakeMembershipRepository();
  const erasure = new FakeAccountErasureStore(conversations, memberships, []);
  const reporter = new RecordingStepReporter();
  const ports = {
    ...groupChangePorts({ conversations, memberships }),
    erasure,
    connections: new FakeConnectionRepository(),
    reporter,
  };
  return { ports, erasure, reporter };
};

describe('handleAccountDeleted — chat (D-147)', () => {
  it('erases, then reports the chat step done', async () => {
    const { ports, reporter } = setup();

    const result = await handleAccountDeleted(ports, event, 1);

    expect(result.ok).toBe(true);
    expect(reporter.reports).toHaveLength(1);
    expect(reporter.reports[0]).toMatchObject({
      type: 'AccountDeletionStepReported',
      userId: 'gone',
      step: 'chat',
      outcome: 'done',
      reason: null,
    });
  });

  it('a failure before the last attempt is returned without a report — SQS will redeliver', async () => {
    const { ports, erasure, reporter } = setup();
    erasure.failOn = 'scrub';

    const result = await handleAccountDeleted(ports, event, LAST_DELIVERY_ATTEMPT - 1);

    expect(result.ok).toBe(false);
    expect(reporter.reports).toEqual([]);
  });

  it('on the last attempt the failure is reported first, so the admin sees which step is stuck', async () => {
    const { ports, erasure, reporter } = setup();
    erasure.failOn = 'scrub';

    const result = await handleAccountDeleted(ports, event, LAST_DELIVERY_ATTEMPT);

    expect(result.ok).toBe(false);
    expect(reporter.reports).toHaveLength(1);
    expect(reporter.reports[0]).toMatchObject({ step: 'chat', outcome: 'failed' });
    expect(reporter.reports[0]?.reason).toContain('scrub failed');
  });

  it('a failed report fails the record, so the erasure and the report both run again', async () => {
    const { ports, reporter } = setup();
    reporter.failWith = { code: 'INTERNAL', message: 'sns down' };

    const result = await handleAccountDeleted(ports, event, 1);

    expect(result.ok).toBe(false);
  });
});
