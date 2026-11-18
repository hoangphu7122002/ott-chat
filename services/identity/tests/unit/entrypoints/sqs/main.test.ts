import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { createHandler } from '@identity/entrypoints/sqs/main.js';
import { DELETION_STEPS } from '@identity/domain/account-deletion.js';
import { FakeAccountDeletionRepository } from '@identity/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const report = (step: string, outcome: 'done' | 'failed' = 'done', userId = 'an') =>
  JSON.stringify({
    type: 'AccountDeletionStepReported',
    eventId: `e-${step}`,
    occurredAt: '2026-01-01T00:00:00.000Z',
    userId,
    step,
    outcome,
    reason: outcome === 'failed' ? 'boom' : null,
  });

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
  return { deletions, handler: createHandler({ deletions, clock }) };
};

describe('identity SQS handler (D-147)', () => {
  it('records each service report; the sign-in goes when the fourth arrives', async () => {
    const { deletions, handler } = await started();

    const response = await handler({
      Records: DELETION_STEPS.map((step) => ({ messageId: `m-${step}`, body: report(step) })),
    });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(deletions.sagas.get('an')?.status).toBe('completed');
    expect(deletions.signInsRemoved).toEqual(['an']);
  });

  it('a redelivered report changes nothing and is not a failure', async () => {
    const { deletions, handler } = await started();
    const record = { messageId: 'm1', body: report('chat') };

    await handler({ Records: [record] });
    const again = await handler({ Records: [record] });

    expect(again).toEqual({ batchItemFailures: [] });
    expect(deletions.sagas.get('an')?.stepsDone).toEqual(['chat']);
  });

  it('a failed report blocks the saga so the admin can see it', async () => {
    const { deletions, handler } = await started();

    await handler({ Records: [{ messageId: 'm1', body: report('media', 'failed') }] });

    expect(deletions.sagas.get('an')?.status).toBe('blocked');
  });

  it('an unknown type is acknowledged, never recorded', async () => {
    const { deletions, handler } = await started();
    const body = JSON.stringify({ type: 'MessageSent', eventId: 'x' });

    const response = await handler({ Records: [{ messageId: 'm1', body }] });

    expect(response).toEqual({ batchItemFailures: [] });
    expect(deletions.sagas.get('an')?.stepsDone).toEqual([]);
  });

  it('a malformed report or bad JSON fails only that record', async () => {
    const { handler } = await started();
    const unknownStep = report('billing');

    const response = await handler({
      Records: [
        { messageId: 'good', body: report('chat') },
        { messageId: 'bad-step', body: unknownStep },
        { messageId: 'bad-json', body: 'not json' },
      ],
    });

    expect(response.batchItemFailures).toEqual([
      { itemIdentifier: 'bad-step' },
      { itemIdentifier: 'bad-json' },
    ]);
  });

  it('a store failure fails the record so SQS redelivers it', async () => {
    const { deletions, handler } = await started();
    deletions.failWith = { code: 'INTERNAL', message: 'db down' };

    const response = await handler({ Records: [{ messageId: 'm1', body: report('chat') }] });

    expect(response.batchItemFailures).toEqual([{ itemIdentifier: 'm1' }]);
  });
});
