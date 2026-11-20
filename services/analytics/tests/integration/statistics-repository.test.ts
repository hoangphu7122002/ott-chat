import { describe, expect, it } from 'vitest';
import { createStatisticsRepository } from '@analytics/adapters/outbound/store/statistics-repository.js';
import { db, randomDay, randomId, sql } from './support.js';

const repository = createStatisticsRepository(db);

/**
 * Rows are inserted directly against `analytics.daily_user_activity` /
 * `analytics.daily_reactions` — the tables `analytics-writer.ts` already
 * writes — rather than through the writer, so this test proves the reader
 * alone, the same separation `reaction-repository.test.ts` (chat) uses for
 * its `summarise` method.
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

const seedReaction = async (day: string, reaction: string, count: number): Promise<void> => {
  await sql`
    insert into analytics.daily_reactions (day, reaction, count) values (${day}, ${reaction}, ${count})`;
};

describe('the statistics repository, end to end', () => {
  it('FR-6.1 — messagesPerDay sums system-wide, across users, never one row per user', async () => {
    const day = randomDay();
    await seedUserActivity({ day, userId: randomId(), messagesSent: 3 });
    await seedUserActivity({ day, userId: randomId(), messagesSent: 4 });

    const result = await repository.messagesPerDay({ from: day, to: day });

    expect(result).toEqual({ ok: true, value: [{ day, count: 7 }] });
  });

  it('FR-6.1 — a day with no activity is absent, not a zero row (the use case fills the gap, not the repository)', async () => {
    const day = randomDay(); // deliberately unseeded — this is the gap itself

    const result = await repository.messagesPerDay({ from: day, to: day });

    expect(result).toEqual({ ok: true, value: [] });
  });

  it('FR-6.2 — dailyActiveUsers counts distinct users that day, one row per user already', async () => {
    const day = randomDay();
    await seedUserActivity({ day, userId: randomId() });
    await seedUserActivity({ day, userId: randomId() });
    await seedUserActivity({ day, userId: randomId() });

    const result = await repository.dailyActiveUsers({ from: day, to: day });

    expect(result).toEqual({ ok: true, value: [{ day, count: 3 }] });
  });

  it('FR-6.3 — byKind totals the six content columns (audio is the voice message, FR-5.14; poll is FR-5.17) plus reactions over the whole range', async () => {
    const day = randomDay();
    await seedUserActivity({ day, userId: randomId(), textCount: 2, imageCount: 1 });
    await seedUserActivity({
      day,
      userId: randomId(),
      videoCount: 1,
      documentCount: 3,
      audioCount: 5,
      pollCount: 6,
      reactionsGiven: 4,
    });

    const result = await repository.byKind({ from: day, to: day });

    expect(result).toEqual({
      ok: true,
      value: [
        { kind: 'text', count: 2 },
        { kind: 'image', count: 1 },
        { kind: 'video', count: 1 },
        { kind: 'document', count: 3 },
        { kind: 'audio', count: 5 },
        { kind: 'poll', count: 6 },
        { kind: 'reaction', count: 4 },
      ],
    });
  });

  it('FR-6.3 — byKind returns all-zero counts, not an empty list, when nothing happened in range', async () => {
    const day = randomDay();

    const result = await repository.byKind({ from: day, to: day });

    expect(result).toEqual({
      ok: true,
      value: [
        { kind: 'text', count: 0 },
        { kind: 'image', count: 0 },
        { kind: 'video', count: 0 },
        { kind: 'document', count: 0 },
        { kind: 'audio', count: 0 },
        { kind: 'poll', count: 0 },
        { kind: 'reaction', count: 0 },
      ],
    });
  });

  it('FR-6.5 — reactionCounts sums by code, across days in range', async () => {
    const day = randomDay();
    const nextDay = new Date(`${day}T00:00:00.000Z`);
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const day2 = nextDay.toISOString().slice(0, 10);
    const reaction = `heart-${randomId()}`;

    await seedReaction(day, reaction, 2);
    await seedReaction(day2, reaction, 5);

    const result = await repository.reactionCounts({ from: day, to: day2 });

    expect(result).toEqual({ ok: true, value: [{ code: reaction, count: 7 }] });
  });
});
