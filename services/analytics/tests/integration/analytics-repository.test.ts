import { describe, expect, it } from 'vitest';
import { createAnalyticsRepository } from '@analytics/adapters/outbound/store/analytics-repository.js';
import { countReactionRow, countUserActivityRow, db, randomId } from './support.js';

const repository = createAnalyticsRepository(db);
const day = '2026-09-25';

describe('the analytics repository: incrementUserActivity', () => {
  it('creates the row on the first call, for the right column', async () => {
    const userId = randomId();

    const result = await repository.incrementUserActivity(day, userId, 'imageCount');

    expect(result.ok).toBe(true);
    const row = await countUserActivityRow(day, userId);
    expect(row).toMatchObject({
      messages_sent: 1,
      image_count: 1,
      text_count: 0,
      video_count: 0,
      document_count: 0,
    });
  });

  it('adds to an existing row rather than replacing it', async () => {
    const userId = randomId();
    await repository.incrementUserActivity(day, userId, 'textCount');

    await repository.incrementUserActivity(day, userId, 'textCount');

    const row = await countUserActivityRow(day, userId);
    expect(row).toMatchObject({ messages_sent: 2, text_count: 2 });
  });
});

describe('the analytics repository: incrementReactionsGiven', () => {
  it('bumps reactions_given without touching messages_sent', async () => {
    const userId = randomId();

    await repository.incrementReactionsGiven(day, userId);

    const row = await countUserActivityRow(day, userId);
    expect(row).toMatchObject({ messages_sent: 0, reactions_given: 1 });
  });
});

describe('the analytics repository: incrementReactionCount', () => {
  it('FR-6.5 — counts a reaction by its code', async () => {
    const reaction = `heart-${randomId()}`; // unique per test; parallel suites share the table

    await repository.incrementReactionCount(day, reaction);
    await repository.incrementReactionCount(day, reaction);

    const row = await countReactionRow(day, reaction);
    expect(row).toMatchObject({ count: 2 });
  });
});
