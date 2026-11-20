import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { createHandler } from '@notification/entrypoints/sqs/main.js';
import { FakeAccountErasure, RecordingStepReporter } from '@notification/tests/unit/erasure-fakes.js';
import { FakeEventStore, FakeNotificationRepository } from '@notification/tests/unit/fakes.js';
import { makePushPorts } from '@notification/tests/unit/push-fakes.js';

function makeDeps() {
  const events = new FakeEventStore();
  const clock = fixedClock(new Date('2026-09-25T10:00:00.000Z'));
  return {
    events,
    notifications: new FakeNotificationRepository(),
    clock,
    push: makePushPorts(events, clock),
    deletion: {
      erasure: new FakeAccountErasure(),
      reporter: new RecordingStepReporter(),
      clock: fixedClock(new Date('2026-09-25T10:00:00.000Z')),
    },
  };
}

const goodBody = JSON.stringify({
  type: 'MessageSent',
  eventId: 'e1',
  occurredAt: '2026-09-25T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  senderId: 'sender',
  kind: 'text',
  preview: 'hi',
  memberIds: ['sender', 'r1'],
});

describe('createHandler (SQS entrypoint)', () => {
  it('returns no batchItemFailures when every record succeeds', async () => {
    const handler = createHandler(makeDeps());

    const response = await handler({ Records: [{ messageId: 'msg-1', body: goodBody }] });

    expect(response).toEqual({ batchItemFailures: [] });
  });

  it("reports only the bad record's messageId — the rest of the batch still succeeds", async () => {
    const deps = makeDeps();
    const handler = createHandler(deps);

    const response = await handler({
      Records: [
        { messageId: 'good-1', body: goodBody },
        { messageId: 'bad-1', body: '{not json' },
        {
          messageId: 'good-2',
          body: JSON.stringify({
            type: 'MessageSent',
            eventId: 'e2',
            occurredAt: 'x',
            messageId: 'm2',
            conversationId: 'c1',
            senderId: 'sender',
            kind: 'text',
            preview: 'hi again',
            memberIds: ['sender', 'r1'],
          }),
        },
      ],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'bad-1' }] });
    // both good records actually ran, not just "did not error"
    expect(deps.notifications.messageNotifications.map((n) => n.messageId).sort()).toEqual(['m1', 'm2']);
  });

  it('treats an unexpected throw the same as a Result failure — isolated, not fatal to the batch', async () => {
    const deps = makeDeps();
    deps.notifications.createMessageNotifications = () => {
      throw new Error('boom');
    };
    const handler = createHandler(deps);

    const response = await handler({
      Records: [
        { messageId: 'throws', body: goodBody },
        {
          messageId: 'fine',
          body: JSON.stringify({
            type: 'ReactionAdded',
            eventId: 'e3',
            occurredAt: 'x',
            messageId: 'm3',
            conversationId: 'c1',
            reactorId: 'r1',
            recipientId: 'sender',
            reaction: 'heart',
          }),
        },
      ],
    });

    expect(response).toEqual({ batchItemFailures: [{ itemIdentifier: 'throws' }] });
  });
});
