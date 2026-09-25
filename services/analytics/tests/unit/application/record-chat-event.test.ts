import { describe, expect, it } from 'vitest';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { recordChatEvent } from '@analytics/application/record-chat-event.js';
import { FakeAnalyticsRepository, FakeProcessedEvents } from '@analytics/tests/unit/fakes.js';

const messageSent: MessageSentEvent = {
  eventId: 'evt-1',
  occurredAt: '2026-09-25T10:00:00.000Z',
  type: 'MessageSent',
  messageId: 'msg-1',
  conversationId: 'conv-1',
  senderId: 'user-1',
  kind: 'image',
  preview: 'a photo',
};

const reactionAdded: ReactionAddedEvent = {
  eventId: 'evt-2',
  occurredAt: '2026-09-25T10:05:00.000Z',
  type: 'ReactionAdded',
  messageId: 'msg-1',
  conversationId: 'conv-1',
  reactorId: 'user-2',
  recipientId: 'user-1',
  reaction: 'heart',
};

describe('recordChatEvent', () => {
  it('FR-6.1/6.3 — a MessageSent increments messages_sent and the kind-specific column, once', async () => {
    const processedEvents = new FakeProcessedEvents();
    const analytics = new FakeAnalyticsRepository();

    const result = await recordChatEvent({ processedEvents, analytics }, messageSent);

    expect(result).toEqual({ ok: true, value: 'applied' });
    const row = analytics.userActivity.get('2026-09-25:user-1');
    expect(row).toEqual({
      messagesSent: 1,
      reactionsGiven: 0,
      textCount: 0,
      imageCount: 1,
      videoCount: 0,
      documentCount: 0,
    });
  });

  it('FR-6.7 — replaying the identical event does not change the total', async () => {
    const processedEvents = new FakeProcessedEvents();
    const analytics = new FakeAnalyticsRepository();

    const first = await recordChatEvent({ processedEvents, analytics }, messageSent);
    const totalAfterFirst = analytics.userActivity.get('2026-09-25:user-1');

    const replay = await recordChatEvent({ processedEvents, analytics }, messageSent);
    const totalAfterReplay = analytics.userActivity.get('2026-09-25:user-1');

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(totalAfterReplay).toEqual(totalAfterFirst);
  });

  it('FR-6.5 — a ReactionAdded increments the reactor’s reactions_given and the reaction’s daily count, once', async () => {
    const processedEvents = new FakeProcessedEvents();
    const analytics = new FakeAnalyticsRepository();

    const first = await recordChatEvent({ processedEvents, analytics }, reactionAdded);
    const replay = await recordChatEvent({ processedEvents, analytics }, reactionAdded);

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(analytics.userActivity.get('2026-09-25:user-2')?.reactionsGiven).toBe(1);
    expect(analytics.reactionCounts.get('2026-09-25:heart')).toBe(1);
  });

  it('a different handler is not this consumer’s concern — a fresh (eventId, handler) claims independently', async () => {
    // Sanity check on the fake's key shape, since the real ledger is keyed
    // (event_id, handler) and this consumer must never suppress another one's claim.
    const processedEvents = new FakeProcessedEvents();
    const first = await processedEvents.claim('evt-1', 'analytics');
    const other = await processedEvents.claim('evt-1', 'notification');
    expect(first).toEqual({ ok: true, value: true });
    expect(other).toEqual({ ok: true, value: true });
  });
});
