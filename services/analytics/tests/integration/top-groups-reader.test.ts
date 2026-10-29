import { describe, expect, it } from 'vitest';
import { createTopGroupsReader } from '@analytics/adapters/outbound/store/top-groups-reader.js';
import { addConversation, bumpConversationActivity, db, randomDay, randomId } from './support.js';

const reader = createTopGroupsReader(db);

/**
 * `topGroups` end to end, against the real database — the join
 * `daily_conversation_activity` ⋈ `analytics.conversations` this ticket (FR-6.4)
 * is the first to write. Each test picks its own day (`randomDay`) so a
 * ranking test is never thrown off by another test's rows for "today".
 */
describe('topGroups (FR-6.4)', () => {
  it('ranks groups by total messages sent in the range, descending', async () => {
    const day = randomDay();
    const busy = randomId();
    const quiet = randomId();
    await addConversation(busy, { name: 'Busy Group' });
    await addConversation(quiet, { name: 'Quiet Group' });
    await bumpConversationActivity(day, busy, 5);
    await bumpConversationActivity(day, quiet, 1);

    const result = await reader.topGroups({ from: day, to: day }, 10);

    expect(result).toEqual({
      ok: true,
      value: [
        { conversationId: busy, name: 'Busy Group', messageCount: 5 },
        { conversationId: quiet, name: 'Quiet Group', messageCount: 1 },
      ],
    });
  });

  it('sums across every day in the range, not just one', async () => {
    const day1 = randomDay();
    const day2 = new Date(new Date(`${day1}T00:00:00.000Z`).getTime() + 86_400_000)
      .toISOString()
      .slice(0, 10);
    const conversationId = randomId();
    await addConversation(conversationId, { name: 'Spread Out' });
    await bumpConversationActivity(day1, conversationId, 3);
    await bumpConversationActivity(day2, conversationId, 4);

    const result = await reader.topGroups({ from: day1, to: day2 }, 10);

    expect(result).toEqual({
      ok: true,
      value: [{ conversationId, name: 'Spread Out', messageCount: 7 }],
    });
  });

  it('excludes a direct conversation — "most active groups" has no meaning for one', async () => {
    const day = randomDay();
    const dm = randomId();
    await addConversation(dm, { kind: 'direct', name: null });
    await bumpConversationActivity(day, dm, 100);

    const result = await reader.topGroups({ from: day, to: day }, 10);

    expect(result).toEqual({ ok: true, value: [] });
  });

  it('excludes a soft-deleted group', async () => {
    const day = randomDay();
    const deleted = randomId();
    await addConversation(deleted, { deleted: true });
    await bumpConversationActivity(day, deleted, 100);

    const result = await reader.topGroups({ from: day, to: day }, 10);

    expect(result).toEqual({ ok: true, value: [] });
  });

  it('honours the limit, keeping the highest counts', async () => {
    const day = randomDay();
    const first = randomId();
    const second = randomId();
    const third = randomId();
    await addConversation(first, { name: 'first' });
    await addConversation(second, { name: 'second' });
    await addConversation(third, { name: 'third' });
    await bumpConversationActivity(day, first, 30);
    await bumpConversationActivity(day, second, 20);
    await bumpConversationActivity(day, third, 10);

    const result = await reader.topGroups({ from: day, to: day }, 2);

    expect(result).toEqual({
      ok: true,
      value: [
        { conversationId: first, name: 'first', messageCount: 30 },
        { conversationId: second, name: 'second', messageCount: 20 },
      ],
    });
  });
});
