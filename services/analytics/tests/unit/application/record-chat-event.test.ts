import { describe, expect, it } from 'vitest';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { recordChatEvent } from '@analytics/application/record-chat-event.js';
import { FakeAnalyticsWriter } from '@analytics/tests/unit/fakes.js';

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
  it('FR-5.12 — a MessageEdited is ignored: an edit must not count the message a second time (FR-6.3)', async () => {
    const analytics = new FakeAnalyticsWriter();
    await recordChatEvent({ analytics }, { ...messageSent, kind: 'text' });

    const result = await recordChatEvent(
      { analytics },
      {
        type: 'MessageEdited',
        eventId: 'evt-edit',
        occurredAt: '2026-09-25T10:03:00.000Z',
        messageId: 'msg-1',
        conversationId: 'conv-1',
        senderId: 'user-1',
      },
    );

    expect(result).toEqual({ ok: true, value: 'ignored' });
    expect(analytics.userActivity.get('2026-09-25:user-1')).toMatchObject({ messagesSent: 1, textCount: 1 });
  });

  it('FR-6.1/6.3 — a MessageSent increments messages_sent and the kind-specific column, once', async () => {
    const analytics = new FakeAnalyticsWriter();

    const result = await recordChatEvent({ analytics }, messageSent);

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
    const analytics = new FakeAnalyticsWriter();

    const first = await recordChatEvent({ analytics }, messageSent);
    const totalAfterFirst = analytics.userActivity.get('2026-09-25:user-1');

    const replay = await recordChatEvent({ analytics }, messageSent);
    const totalAfterReplay = analytics.userActivity.get('2026-09-25:user-1');

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(totalAfterReplay).toEqual(totalAfterFirst);
  });

  it('FR-6.5 — a ReactionAdded increments the reactor’s reactions_given and the reaction’s daily count, once', async () => {
    const analytics = new FakeAnalyticsWriter();

    const first = await recordChatEvent({ analytics }, reactionAdded);
    const replay = await recordChatEvent({ analytics }, reactionAdded);

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(analytics.userActivity.get('2026-09-25:user-2')?.reactionsGiven).toBe(1);
    expect(analytics.reactionCounts.get('2026-09-25:heart')).toBe(1);
  });
});

describe('recordChatEvent — a reaction taken back is not a reaction given', () => {
  it('counts nothing for ReactionRemoved (FR-6.5, FR-6.3)', async () => {
    // Release #8 found three rows in dev keyed on the empty string, because
    // `removeReaction` published a `ReactionAdded` with `reaction: ''` and
    // this writer incremented blindly. "Distribution by content type" read
    // 6 reactions where there were 3.
    const analytics = new FakeAnalyticsWriter();

    const result = await recordChatEvent(
      { analytics },
      {
        type: 'ReactionRemoved',
        eventId: '01a0dd00-0000-7000-8000-000000000001',
        occurredAt: '2026-09-27T10:00:00.000Z',
        messageId: 'msg-1',
        conversationId: 'conv-1',
        reactorId: 'user-1',
        recipientId: 'user-2',
      },
    );

    expect(result.ok).toBe(true);
    expect(analytics.reactionCounts.size).toBe(0);
    expect(analytics.userActivity.size).toBe(0);
  });
  it('D-121 — ignores a system message explicitly: nothing claimed, nothing counted', async () => {
    const analytics = new FakeAnalyticsWriter();

    const result = await recordChatEvent({ analytics }, { ...messageSent, kind: 'system', preview: '' });

    expect(result).toEqual({ ok: true, value: 'ignored' });
    expect(analytics.userActivity.size).toBe(0);

    // Not claimed either: the same event id, as content, still counts once.
    const asContent = await recordChatEvent({ analytics }, messageSent);
    expect(asContent).toEqual({ ok: true, value: 'applied' });
  });
});
