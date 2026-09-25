import { describe, expect, it } from 'vitest';
import type { MessageSentEvent } from '@chat/contract/events/message-sent.js';
import type { ReactionAddedEvent } from '@chat/contract/events/reaction-added.js';
import { createAnalyticsWriter } from '@analytics/adapters/outbound/store/analytics-writer.js';
import { countReactionRow, countUserActivityRow, db, randomId, sql } from './support.js';

const writer = createAnalyticsWriter(db);
const day = '2026-09-25';

/**
 * The requirement this ticket is judged by, proved against the real
 * database rather than a fake: process an event, read the total, replay the
 * identical event, and assert the total did not move (FR-6.7). This is the
 * real risk surface — the fake in `tests/unit` proves the branching, this
 * proves the transaction underneath it actually holds.
 */
describe('the analytics writer, end to end', () => {
  it('FR-6.7 — a MessageSent replay does not change the total, and claims the ledger', async () => {
    const senderId = randomId();
    const event: MessageSentEvent = {
      eventId: randomId(),
      occurredAt: `${day}T10:00:00.000Z`,
      type: 'MessageSent',
      messageId: randomId(),
      conversationId: randomId(),
      senderId,
      kind: 'text',
      preview: 'hi',
    };

    const first = await writer.apply(event);
    const totalAfterFirst = await countUserActivityRow(day, senderId);
    const replay = await writer.apply(event);
    const totalAfterReplay = await countUserActivityRow(day, senderId);

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(totalAfterFirst).toMatchObject({ messages_sent: 1, text_count: 1 });
    expect(totalAfterReplay).toEqual(totalAfterFirst);

    const ledger = await sql`
      select handler from public.processed_events where event_id = ${event.eventId}`;
    expect(ledger.map((row) => row.handler)).toEqual(['analytics']);
  });

  it('FR-6.5/FR-6.7 — a ReactionAdded replay leaves BOTH tables it touches unchanged', async () => {
    // This is the two-write case: one event, two tables (daily_user_activity
    // AND daily_reactions). Both must be claimed by the same insert, in the
    // same transaction, or a replay could leave one of the two re-counted.
    const reactorId = randomId();
    const reaction = `heart-${randomId()}`;
    const event: ReactionAddedEvent = {
      eventId: randomId(),
      occurredAt: `${day}T10:00:00.000Z`,
      type: 'ReactionAdded',
      messageId: randomId(),
      conversationId: randomId(),
      reactorId,
      recipientId: randomId(),
      reaction,
    };

    const first = await writer.apply(event);
    const userActivityAfterFirst = await countUserActivityRow(day, reactorId);
    const reactionCountAfterFirst = await countReactionRow(day, reaction);

    const replay = await writer.apply(event);
    const userActivityAfterReplay = await countUserActivityRow(day, reactorId);
    const reactionCountAfterReplay = await countReactionRow(day, reaction);

    expect(first).toEqual({ ok: true, value: 'applied' });
    expect(replay).toEqual({ ok: true, value: 'duplicate' });
    expect(userActivityAfterFirst).toMatchObject({ reactions_given: 1 });
    expect(reactionCountAfterFirst).toMatchObject({ count: 1 });
    expect(userActivityAfterReplay).toEqual(userActivityAfterFirst);
    expect(reactionCountAfterReplay).toEqual(reactionCountAfterFirst);
  });
});
