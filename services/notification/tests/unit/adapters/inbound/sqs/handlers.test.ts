import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { processRecord } from '@notification/adapters/inbound/sqs/handlers.js';
import { FakeAccountErasure, RecordingStepReporter } from '@notification/tests/unit/erasure-fakes.js';
import { FakeEventStore, FakeNotificationRepository } from '@notification/tests/unit/fakes.js';

function makeDeps() {
  return {
    events: new FakeEventStore(),
    notifications: new FakeNotificationRepository(),
    clock: fixedClock(new Date('2026-09-25T10:00:00.000Z')),
    deletion: {
      erasure: new FakeAccountErasure(),
      reporter: new RecordingStepReporter(),
      clock: fixedClock(new Date('2026-09-25T10:00:00.000Z')),
    },
  };
}

const messageSentBody = JSON.stringify({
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

const reactionAddedBody = JSON.stringify({
  type: 'ReactionAdded',
  eventId: 'e2',
  occurredAt: '2026-09-25T10:00:00.000Z',
  messageId: 'm1',
  conversationId: 'c1',
  reactorId: 'r1',
  recipientId: 'sender',
  reaction: 'heart',
});

describe('processRecord', () => {
  it('routes a MessageSent body to the message-sent use case', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, messageSentBody);

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(1);
  });

  it('routes a ReactionAdded body to the reaction-added use case', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, reactionAddedBody);

    expect(result.ok).toBe(true);
    expect(deps.notifications.reactionNotifications.size).toBe(1);
  });

  it('fails on a malformed body without touching any port', async () => {
    const deps = makeDeps();

    const result = await processRecord(deps, '{not json');

    expect(result.ok).toBe(false);
    expect(deps.notifications.messageNotifications).toHaveLength(0);
  });

  it('succeeds without side effects on an event type it does not handle', async () => {
    const deps = makeDeps();

    const result = await processRecord(
      deps,
      JSON.stringify({ type: 'Other', eventId: 'e9', occurredAt: 'x' }),
    );

    expect(result.ok).toBe(true);
  });
});

describe('processRecord — a reaction taken back', () => {
  it('sends no notification for ReactionRemoved (FR-8.2 is "someone reacts")', async () => {
    // Until release #8 gave removal its own event type, taking a reaction
    // back arrived here as a `ReactionAdded` with an empty code and told the
    // message's owner that someone had reacted — the opposite of what
    // happened. `shouldNotifyReaction` did not catch it: it only filters a
    // self-reaction.
    const deps = makeDeps();

    const result = await processRecord(
      deps,
      JSON.stringify({
        type: 'ReactionRemoved',
        eventId: '01a0dd00-0000-7000-8000-000000000002',
        occurredAt: '2026-09-27T10:00:00.000Z',
        messageId: 'msg-1',
        conversationId: 'conv-1',
        reactorId: 'user-1',
        recipientId: 'user-2',
      }),
    );

    expect(result.ok).toBe(true);
    expect(deps.notifications.reactionNotifications.size).toBe(0);
  });

  it('D-121 — a system MessageSent end to end: acknowledged, and nobody is notified', async () => {
    const deps = makeDeps();
    const result = await processRecord(
      deps,
      JSON.stringify({
        type: 'MessageSent',
        eventId: 'e-sys',
        occurredAt: '2026-09-25T10:00:00.000Z',
        messageId: 'm-sys',
        conversationId: 'c1',
        senderId: 'sender',
        kind: 'system',
        preview: '',
      }),
    );
    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(0);
  });
});
