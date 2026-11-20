import { describe, expect, it } from 'vitest';
import { createMyActivityReader } from '@analytics/adapters/outbound/store/my-activity-reader.js';
import { db, randomDay, randomId, sql } from './support.js';

const reader = createMyActivityReader(db);

/**
 * `myActivity` (D-124, release #12 ticket S1) against the real
 * `analytics.daily_user_activity` table — proves the `where user_id = $1`
 * filter, the `ContentKindDto` order, `reaction = reactions_given`, and
 * `activeDays` counting a reaction-only day, none of which the unit fake
 * (`tests/unit/fakes.ts`) can prove, since it never runs a query.
 */
const seedUserActivity = async (row: {
  day: string;
  userId: string;
  messagesSent?: number;
  textCount?: number;
  imageCount?: number;
  videoCount?: number;
  documentCount?: number;
  audioCount?: number;
  pollCount?: number;
  reactionsGiven?: number;
}): Promise<void> => {
  await sql`
    insert into analytics.daily_user_activity
      (day, user_id, messages_sent, text_count, image_count, video_count, document_count, audio_count, poll_count, reactions_given)
    values (${row.day}, ${row.userId}, ${row.messagesSent ?? 0}, ${row.textCount ?? 0}, ${row.imageCount ?? 0},
            ${row.videoCount ?? 0}, ${row.documentCount ?? 0}, ${row.audioCount ?? 0}, ${row.pollCount ?? 0}, ${row.reactionsGiven ?? 0})`;
};

const nextDay = (day: string): string => {
  const d = new Date(`${day}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

describe('the my-activity reader, end to end', () => {
  it("reads only the caller's own rows — a second user's activity never leaks in", async () => {
    const day = randomDay();
    const alice = randomId();
    const bob = randomId();
    await seedUserActivity({ day, userId: alice, messagesSent: 3, textCount: 3 });
    await seedUserActivity({ day, userId: bob, messagesSent: 9, textCount: 9 });

    const result = await reader.myActivity(alice, { from: day, to: day });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.totals).toEqual({ messagesSent: 3, reactionsGiven: 0, activeDays: 1 });
    expect(result.value.messagesPerDay).toEqual([{ day, count: 3 }]);
  });

  it('returns kinds in ContentKindDto order, with reaction equal to reactions_given', async () => {
    const day = randomDay();
    const userId = randomId();
    await seedUserActivity({
      day,
      userId,
      messagesSent: 6,
      textCount: 2,
      imageCount: 1,
      videoCount: 1,
      documentCount: 2,
      audioCount: 3,
      pollCount: 4,
      reactionsGiven: 5,
    });

    const result = await reader.myActivity(userId, { from: day, to: day });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.kinds).toEqual([
      { kind: 'text', count: 2 },
      { kind: 'image', count: 1 },
      { kind: 'video', count: 1 },
      { kind: 'document', count: 2 },
      { kind: 'audio', count: 3 },
      { kind: 'poll', count: 4 },
      { kind: 'reaction', count: 5 },
    ]);
    expect(result.value.totals.reactionsGiven).toBe(5);
  });

  it('activeDays counts a day with only reactions and no messages sent', async () => {
    const day = randomDay();
    const userId = randomId();
    await seedUserActivity({ day, userId, messagesSent: 0, reactionsGiven: 2 });

    const result = await reader.myActivity(userId, { from: day, to: day });

    expect(result).toMatchObject({
      ok: true,
      value: {
        messagesPerDay: [],
        kinds: [
          { kind: 'text', count: 0 },
          { kind: 'image', count: 0 },
          { kind: 'video', count: 0 },
          { kind: 'document', count: 0 },
          { kind: 'audio', count: 0 },
          { kind: 'poll', count: 0 },
          { kind: 'reaction', count: 2 },
        ],
        totals: { messagesSent: 0, reactionsGiven: 2, activeDays: 1 },
      },
    });
  });

  it('messagesPerDay only carries days with messages_sent > 0, across a multi-day range', async () => {
    const day1 = randomDay();
    const day2 = nextDay(day1);
    const userId = randomId();
    await seedUserActivity({ day: day1, userId, messagesSent: 4, textCount: 4 });
    await seedUserActivity({ day: day2, userId, messagesSent: 0, reactionsGiven: 1 });

    const result = await reader.myActivity(userId, { from: day1, to: day2 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.messagesPerDay).toEqual([{ day: day1, count: 4 }]);
    expect(result.value.totals).toEqual({ messagesSent: 4, reactionsGiven: 1, activeDays: 2 });
  });

  it('excludes a day outside the requested range', async () => {
    const day = randomDay();
    const outside = nextDay(nextDay(day));
    const userId = randomId();
    await seedUserActivity({ day, userId, messagesSent: 1, textCount: 1 });
    await seedUserActivity({ day: outside, userId, messagesSent: 7, textCount: 7 });

    const result = await reader.myActivity(userId, { from: day, to: day });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.totals.messagesSent).toBe(1);
  });

  it('returns all-zero totals and no points for a range with no rows at all', async () => {
    const day = randomDay();
    const userId = randomId();

    const result = await reader.myActivity(userId, { from: day, to: day });

    expect(result).toMatchObject({
      ok: true,
      value: {
        messagesPerDay: [],
        kinds: [
          { kind: 'text', count: 0 },
          { kind: 'image', count: 0 },
          { kind: 'video', count: 0 },
          { kind: 'document', count: 0 },
          { kind: 'audio', count: 0 },
          { kind: 'poll', count: 0 },
          { kind: 'reaction', count: 0 },
        ],
        totals: { messagesSent: 0, reactionsGiven: 0, activeDays: 0 },
      },
    });
  });
});
