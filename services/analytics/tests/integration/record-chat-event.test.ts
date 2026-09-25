import { describe, expect, it } from 'vitest';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import { recordChatEvent } from '@analytics/application/record-chat-event.js';
import { createAnalyticsRepository } from '@analytics/adapters/outbound/store/analytics-repository.js';
import { createProcessedEventsRepository } from '@analytics/adapters/outbound/store/processed-events-repository.js';
import { countUserActivityRow, db, randomId } from './support.js';

const ports = {
  processedEvents: createProcessedEventsRepository(db),
  analytics: createAnalyticsRepository(db),
};

/**
 * The requirement this ticket is judged by, proved against the real
 * database rather than a fake: process an event, read the total, replay the
 * identical event, and assert the total did not move (FR-6.7). This is the
 * real risk surface — the fake in `tests/unit` proves the use case's
 * branching, this proves the SQL underneath it actually holds.
 */
describe('recordChatEvent, end to end', () => {
  it('FR-6.7 — replaying the same event does not change the total', async () => {
    const senderId = randomId();
    const event: MessageSentEvent = {
      eventId: randomId(),
      occurredAt: '2026-09-25T10:00:00.000Z',
      type: 'MessageSent',
      messageId: randomId(),
      conversationId: randomId(),
      senderId,
      kind: 'text',
      preview: 'hi',
    };

    const first = await recordChatEvent(ports, event);
    const totalAfterFirst = await countUserActivityRow('2026-09-25', senderId);

    const replay = await recordChatEvent(ports, event);
    const totalAfterReplay = await countUserActivityRow('2026-09-25', senderId);

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(totalAfterFirst).toMatchObject({ messages_sent: 1, text_count: 1 });
    expect(totalAfterReplay).toEqual(totalAfterFirst);
  });
});
