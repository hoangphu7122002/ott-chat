import { describe, expect, it } from 'vitest';
import type { AdminUserDto } from '@identity/contract/api/admin';
import { hasAccountFilters, matchesStatus, parseAccountsView, viewAccounts } from './view';

const NOW = new Date('2026-11-18T00:00:00.000Z');

const account = (userId: string, extra: Partial<AdminUserDto> = {}): AdminUserDto => ({
  userId,
  email: `${userId}@example.test`,
  displayName: userId,
  createdAt: '2026-11-01T00:00:00.000Z',
  lockedUntil: null,
  deleted: false,
  isAdmin: false,
  roles: [],
  deletion: null,
  ...extra,
});

const ROWS = [
  account('a', { createdAt: '2026-11-03T00:00:00.000Z' }),
  account('b', { lockedUntil: '2026-12-01T00:00:00.000Z', createdAt: '2026-11-02T00:00:00.000Z' }),
  account('c', { deleted: true, createdAt: '2026-11-05T00:00:00.000Z' }),
  account('d', {
    isAdmin: true,
    lockedUntil: '2026-11-10T00:00:00.000Z',
    createdAt: '2026-11-04T00:00:00.000Z',
  }),
];

describe('parseAccountsView', () => {
  it('reads q, status and sort', () => {
    const view = parseAccountsView(new URLSearchParams('q=an&status=locked&sort=created:desc'));
    expect(view).toEqual({ q: 'an', status: 'locked', sort: { key: 'created', dir: 'desc' } });
    expect(hasAccountFilters(view)).toBe(true);
  });

  it('drops an unknown status or sort instead of failing', () => {
    const view = parseAccountsView(new URLSearchParams('status=banned&sort=x:asc'));
    expect(view).toEqual({ q: '', status: undefined, sort: null });
    expect(hasAccountFilters(view)).toBe(false);
  });
});

describe('matchesStatus', () => {
  it('treats an expired lock as active (the page may have sat open past the deadline)', () => {
    expect(matchesStatus(ROWS[3]!, 'locked', NOW)).toBe(false);
    expect(matchesStatus(ROWS[3]!, 'active', NOW)).toBe(true);
    expect(matchesStatus(ROWS[3]!, 'admin', NOW)).toBe(true);
  });

  it('deleted wins over everything else about the lock', () => {
    expect(matchesStatus(ROWS[2]!, 'deleted', NOW)).toBe(true);
    expect(matchesStatus(ROWS[2]!, 'active', NOW)).toBe(false);
  });
});

describe('viewAccounts', () => {
  const view = (query: string) => parseAccountsView(new URLSearchParams(query));
  const ids = (rows: readonly AdminUserDto[]) => rows.map((r) => r.userId);

  it('filters by status', () => {
    expect(ids(viewAccounts(ROWS, view('status=locked'), NOW))).toEqual(['b']);
    expect(ids(viewAccounts(ROWS, view('status=active'), NOW))).toEqual(['a', 'd']);
  });

  it('sorts by created, newest first on the first click', () => {
    expect(ids(viewAccounts(ROWS, view('sort=created:desc'), NOW))).toEqual(['c', 'd', 'a', 'b']);
  });

  it('sorts by status: active, then locked, then deleted', () => {
    expect(ids(viewAccounts(ROWS, view('sort=status:asc'), NOW))).toEqual(['a', 'd', 'b', 'c']);
  });

  it('combines a filter and a sort', () => {
    expect(ids(viewAccounts(ROWS, view('status=active&sort=created:desc'), NOW))).toEqual(['d', 'a']);
  });
});
