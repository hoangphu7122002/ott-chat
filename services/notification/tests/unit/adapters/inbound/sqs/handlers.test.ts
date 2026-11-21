import { describe, expect, it } from 'vitest';
import { fixedClock } from '@ott/kernel';
import { processRecord } from '@notification/adapters/inbound/sqs/handlers.js';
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

  it('D-189 — a MessageSent with a push audience also sends the phone notification, beside the in-app one', async () => {
    const deps = makeDeps();
    deps.push.devices.seed('r1', 'r1-phone-token-abcdefghijklmnop');

    const result = await processRecord(
      deps,
      JSON.stringify({ ...JSON.parse(messageSentBody), pushAudienceIds: ['r1'], senderName: 'Ada' }),
    );

    expect(result.ok).toBe(true);
    expect(deps.notifications.messageNotifications).toHaveLength(1);
    expect(deps.push.sender.sent).toHaveLength(1);
    expect(deps.push.sender.sent[0]?.payload).toMatchObject({ title: 'Ada', body: 'hi' });
  });

  it('D-189 — a transient push failure fails the record, but the in-app notification was still written', async () => {
    const deps = makeDeps();
    deps.push.devices.seed('r1', 'r1-phone-token-abcdefghijklmnop');
    deps.push.sender.outcomes.set('r1-phone-token-abcdefghijklmnop', 'retry');

    const result = await processRecord(
      deps,
      JSON.stringify({ ...JSON.parse(messageSentBody), pushAudienceIds: ['r1'] }),
    );

    expect(result.ok).toBe(false);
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

  it('D-193 — a ReactionAdded sends the phone notification beside the in-app one, once the person turned reactions on', async () => {
    const deps = makeDeps();
    deps.push.devices.seed('sender', 'sender-phone-token-abcdefghijk');
    const body = JSON.stringify({
      ...JSON.parse(reactionAddedBody),
      pushAudienceIds: ['sender'],
      reactorName: 'Rae',
    });

    await processRecord(deps, body); // off by default
    expect(deps.push.sender.sent).toHaveLength(0);

    deps.push.preferences.set('sender', { reaction: true });
    const result = await processRecord(deps, body.replace('"e2"', '"e3"'));

    expect(result.ok).toBe(true);
    expect(deps.push.sender.sent).toHaveLength(1);
    expect(deps.push.sender.sent[0]?.payload).toMatchObject({ type: 'reaction', title: 'Rae' });
  });

  it('D-193 — a pending FriendshipChanged sends the friend-request notification and writes no in-app row', async () => {
    const deps = makeDeps();
    deps.push.devices.seed('b', 'b-phone-token-abcdefghijklmnop');

    const result = await processRecord(
      deps,
      JSON.stringify({
        type: 'FriendshipChanged',
        eventId: 'f1',
        occurredAt: '2026-09-25T10:00:00.000Z',
        requestId: 'req1',
        fromUserId: 'a',
        toUserId: 'b',
        status: 'pending',
        deletedAt: null,
        fromDisplayName: 'Ada',
      }),
    );

    expect(result.ok).toBe(true);
    expect(deps.push.sender.sent[0]?.payload).toMatchObject({ type: 'friend_request' });
    expect(deps.notifications.messageNotifications).toHaveLength(0);
  });
});
