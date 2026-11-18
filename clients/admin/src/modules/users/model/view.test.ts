import { describe, expect, it } from 'vitest';
import type { AdminUserActivityDto } from '@analytics/contract/api/statistics';
import { hasUserFilters, parseUsersView, viewUsers } from './view';

const user = (
  userId: string,
  displayName: string,
  email: string,
  messagesSent: number,
): AdminUserActivityDto => ({ userId, displayName, email, messagesSent, reactionsGiven: 0, activeDays: 1 });

const ROWS = [
  user('1', 'Nguyễn Văn An', 'an@example.test', 90),
  user('2', 'Trần Thị Bình', 'binh@example.test', 40),
  user('3', '', 'noname@example.test', 40),
  user('4', 'Phạm Minh Đức', 'duc@example.test', 7),
];

describe('parseUsersView', () => {
  it('reads q and sort from the query string', () => {
    const view = parseUsersView(new URLSearchParams('q=%20an%20&sort=messages:asc'));
    expect(view).toEqual({ q: 'an', sort: { key: 'messages', dir: 'asc' } });
    expect(hasUserFilters(view)).toBe(true);
  });

  it('falls back to no filter and server order on garbage', () => {
    const view = parseUsersView(new URLSearchParams('sort=bogus:up'));
    expect(view).toEqual({ q: '', sort: null });
    expect(hasUserFilters(view)).toBe(false);
  });
});

describe('viewUsers', () => {
  it('filters by accent-insensitive name or email, using the email for a nameless user', () => {
    const view = parseUsersView(new URLSearchParams('q=duc'));
    expect(viewUsers(ROWS, view).map((r) => r.userId)).toEqual(['4']);
    expect(viewUsers(ROWS, parseUsersView(new URLSearchParams('q=noname'))).map((r) => r.userId)).toEqual([
      '3',
    ]);
  });

  it('keeps the server order with no sort', () => {
    expect(viewUsers(ROWS, parseUsersView(new URLSearchParams(''))).map((r) => r.userId)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);
  });

  it('sorts numbers ascending, ties in server order', () => {
    const view = parseUsersView(new URLSearchParams('sort=messages:asc'));
    expect(viewUsers(ROWS, view).map((r) => r.userId)).toEqual(['4', '2', '3', '1']);
  });

  it('sorts names by locale, nameless users by their email', () => {
    const view = parseUsersView(new URLSearchParams('sort=name:asc'));
    expect(viewUsers(ROWS, view).map((r) => r.userId)).toEqual(['1', '3', '4', '2']);
  });
});
