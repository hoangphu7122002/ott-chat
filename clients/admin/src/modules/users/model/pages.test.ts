import { describe, expect, it } from 'vitest';
import type { AdminUserActivityDto } from '@analytics/contract/api/statistics';
import { flattenPages, userLabel } from './pages';

const user = (userId: string, messagesSent = 1): AdminUserActivityDto => ({
  userId,
  displayName: userId.toUpperCase(),
  email: `${userId}@x.test`,
  messagesSent,
  reactionsGiven: 0,
  activeDays: 1,
});

describe('flattenPages', () => {
  it('keeps page order across pages', () => {
    const rows = flattenPages([
      { items: [user('a'), user('b')], nextCursor: 'c1' },
      { items: [user('c')], nextCursor: null },
    ]);
    expect(rows.map((r) => r.userId)).toEqual(['a', 'b', 'c']);
  });

  it('drops a user already listed by an earlier page', () => {
    const rows = flattenPages([
      { items: [user('a'), user('b')], nextCursor: 'c1' },
      { items: [user('b', 99), user('c')], nextCursor: null },
    ]);
    expect(rows.map((r) => r.userId)).toEqual(['a', 'b', 'c']);
    expect(rows[1]?.messagesSent).toBe(1);
  });

  it('no pages, no rows', () => {
    expect(flattenPages([])).toEqual([]);
  });
});

describe('userLabel', () => {
  it('uses the display name, or the email when it is blank', () => {
    expect(userLabel({ displayName: 'An', email: 'an@x.test' })).toBe('An');
    expect(userLabel({ displayName: '  ', email: 'an@x.test' })).toBe('an@x.test');
  });
});
