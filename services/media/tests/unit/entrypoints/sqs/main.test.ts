import { describe, expect, it } from 'vitest';
import { LAST_DELIVERY_ATTEMPT } from '@identity/contract/events/account-deletion-step-reported.js';
import { fixedClock } from '@ott/kernel';
import { createHandler } from '@media/entrypoints/sqs/main.js';
import { FakeMediaObjects, RecordingStepReporter } from '@media/tests/unit/fakes.js';

const GONE = '0196f3a0-1111-7222-8333-944455556666';

const deps = () => {
  const objects = new FakeMediaObjects(new Set([`uploads/${GONE}/a`]));
  const reporter = new RecordingStepReporter();
  return { objects, reporter, handler: createHandler({ objects, reporter, clock: fixedClock(new Date()) }) };
};

const accountDeleted = (userId = GONE) =>
  JSON.stringify({ type: 'AccountDeleted', eventId: 'e1', occurredAt: '2026-02-01T00:00:00.000Z', userId });

describe('media SQS handler (D-147)', () => {
  it('purges a deleted account’s objects and reports the step', async () => {
    const { objects, reporter, handler } = deps();

    const response = await handler({ Records: [{ messageId: 'm1', body: accountDeleted() }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(objects.keys.size).toBe(0);
    expect(reporter.reports).toEqual([expect.objectContaining({ step: 'media', outcome: 'done' })]);
  });

  it('a redelivery is safe: nothing left, still reported, still no failure', async () => {
    const { reporter, handler } = deps();
    const record = { messageId: 'm1', body: accountDeleted() };

    await handler({ Records: [record] });
    const again = await handler({ Records: [record] });

    expect(again).toEqual({ batchItemFailures: [] });
    expect(reporter.reports).toHaveLength(2);
  });

  it('any other event type is acknowledged and touches nothing', async () => {
    const { objects, reporter, handler } = deps();
    const body = JSON.stringify({ type: 'MessageSent', eventId: 'x' });

    const response = await handler({ Records: [{ messageId: 'm1', body }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(objects.keys.size).toBe(1);
    expect(reporter.reports).toEqual([]);
  });

  it('a malformed event or bad JSON fails only that record', async () => {
    const { handler } = deps();
    const noUser = JSON.stringify({ type: 'AccountDeleted', eventId: 'e', occurredAt: 'x' });

    const response = await handler({
      Records: [
        { messageId: 'good', body: accountDeleted() },
        { messageId: 'no-user', body: noUser },
        { messageId: 'json', body: '{nope' },
      ],
    });

    expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'no-user' }, { itemIdentifier: 'json' }]);
  });

  it('a bucket failure on the last attempt is reported and still fails the record', async () => {
    const { objects, reporter, handler } = deps();
    objects.failWith = { code: 'INTERNAL', message: 'S3 down' };

    const response = await handler({
      Records: [
        {
          messageId: 'm1',
          body: accountDeleted(),
          attributes: { ApproximateReceiveCount: String(LAST_DELIVERY_ATTEMPT) },
        },
      ],
    });

    expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
    expect(reporter.reports).toEqual([expect.objectContaining({ outcome: 'failed' })]);
  });
});
