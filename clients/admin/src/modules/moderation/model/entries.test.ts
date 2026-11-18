import { describe, expect, it } from 'vitest';
import type { ModerationEntryDto } from '@chat/contract/api/admin';
import type { InfiniteData } from '@tanstack/react-query';
import type { ModerationPageDto, ModerationReviewDto } from '@chat/contract/api/admin';
import {
  CLAMP_CHARS,
  conversationLabel,
  flattenModerationPages,
  isLongText,
  optimisticReview,
  reviewsOf,
  toReviewRequest,
  withReview,
} from './entries';

const entry = (messageId: string, conversationName: string | null = null): ModerationEntryDto => ({
  messageId,
  conversationId: 'c',
  conversationName,
  senderId: 's',
  senderName: 'S',
  body: 'x',
  reason: 'Spam',
  sentAt: '2026-10-01T00:00:00Z',
  retractedAt: '2026-10-02T00:00:00Z',
  review: null,
});

describe('flattenModerationPages', () => {
  it('keeps order and drops a repeated message', () => {
    const rows = flattenModerationPages([
      { items: [entry('a'), entry('b')], nextCursor: 'n' },
      { items: [entry('b'), entry('c')], nextCursor: null },
    ]);
    expect(rows.map((r) => r.messageId)).toEqual(['a', 'b', 'c']);
  });
});

describe('isLongText', () => {
  it('clamps past the character limit or more than three lines', () => {
    expect(isLongText(null)).toBe(false);
    expect(isLongText('short')).toBe(false);
    expect(isLongText('x'.repeat(CLAMP_CHARS))).toBe(false);
    expect(isLongText('x'.repeat(CLAMP_CHARS + 1))).toBe(true);
    expect(isLongText('a\nb\nc')).toBe(false);
    expect(isLongText('a\nb\nc\nd')).toBe(true);
  });
});

describe('conversationLabel', () => {
  it('is the name, or null for a direct conversation', () => {
    expect(conversationLabel(entry('a', 'Study group'))).toBe('Study group');
    expect(conversationLabel(entry('a', null))).toBeNull();
    expect(conversationLabel(entry('a', '  '))).toBeNull();
  });
});

const reviewDto = (over: Partial<ModerationReviewDto> = {}): ModerationReviewDto => ({
  decision: 'approved',
  reason: null,
  reviewerId: 'admin',
  decidedAt: '2026-11-18T00:00:00.000Z',
  restored: false,
  ...over,
});

const cache = (): InfiniteData<ModerationPageDto, string | undefined> => ({
  pageParams: [undefined, 'n'],
  pages: [
    { items: [entry('a'), entry('b')], nextCursor: 'n' },
    { items: [entry('c')], nextCursor: null },
  ],
});

describe('reviewsOf', () => {
  it('maps the server reviews by message id and leaves unreviewed entries out', () => {
    const reviewed = {
      ...entry('b'),
      review: reviewDto({ decision: 'rejected', reason: 'wrongRetraction', restored: true }),
    };
    expect(reviewsOf([entry('a'), reviewed])).toEqual({
      b: { decision: 'rejected', reason: 'wrongRetraction', at: '2026-11-18T00:00:00.000Z', restored: true },
    });
  });
});

describe('toReviewRequest', () => {
  it('sends a rejection with its reason, an approval without, and null as a withdrawal', () => {
    expect(toReviewRequest({ decision: 'rejected', reason: 'other' })).toEqual({
      decision: 'rejected',
      reason: 'other',
    });
    expect(toReviewRequest({ decision: 'approved' })).toEqual({ decision: 'approved' });
    expect(toReviewRequest(null)).toEqual({ decision: 'pending' });
  });
});

describe('optimisticReview', () => {
  it('guesses what the server will answer: only "removed by mistake" restores', () => {
    const now = new Date('2026-11-18T01:00:00.000Z');
    expect(optimisticReview({ decision: 'rejected', reason: 'wrongRetraction' }, now).restored).toBe(true);
    expect(optimisticReview({ decision: 'rejected', reason: 'other' }, now).restored).toBe(false);
    expect(optimisticReview({ decision: 'approved' }, now)).toMatchObject({
      reason: null,
      decidedAt: now.toISOString(),
    });
  });
});

describe('withReview', () => {
  it('replaces one entry across pages and shares every other object', () => {
    const before = cache();
    const next = withReview(before, 'c', reviewDto());
    expect(next.pages[1]?.items[0]?.review).toEqual(reviewDto());
    expect(next.pages[0]).toBe(before.pages[0]);
    expect(before.pages[1]?.items[0]?.review).toBeNull();
  });

  it('null clears a review, and an unknown id changes nothing', () => {
    const reviewed = withReview(cache(), 'a', reviewDto());
    expect(withReview(reviewed, 'a', null).pages[0]?.items[0]?.review).toBeNull();
    expect(withReview(reviewed, 'zzz', reviewDto())).toEqual(reviewed);
  });
});
