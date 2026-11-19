import { describe, expect, it } from 'vitest';
import type { AccountDeletionDto } from '@identity/contract/api/account-deletion';
import type { AdminUserDto } from '@identity/contract/api/admin';
import {
  accountLabel,
  actionFor,
  canDeleteAccount,
  canRetryDeletion,
  classifyActionError,
  deletionBadge,
  deletionStepRows,
  deriveStatus,
  flattenAccountPages,
  reasonParam,
  searchParam,
} from './accounts';

const NOW = new Date('2026-10-03T12:00:00Z');
const FUTURE = '2026-10-10T00:00:00Z';
const PAST = '2026-10-01T00:00:00Z';

const user = (userId: string, extra: Partial<AdminUserDto> = {}): AdminUserDto => ({
  userId,
  email: `${userId}@x.test`,
  displayName: userId.toUpperCase(),
  createdAt: '2026-01-01T00:00:00Z',
  lockedUntil: null,
  deleted: false,
  isAdmin: false,
  roles: [],
  deletion: null,
  ...extra,
});

describe('deriveStatus', () => {
  it('active when nothing applies', () => {
    expect(deriveStatus(user('a'), NOW)).toEqual({ state: { kind: 'active' }, isAdmin: false });
  });

  it('locked while the lock ends in the future', () => {
    expect(deriveStatus(user('a', { lockedUntil: FUTURE }), NOW).state).toEqual({
      kind: 'locked',
      until: FUTURE,
    });
  });

  it('a lock in the past is over', () => {
    expect(deriveStatus(user('a', { lockedUntil: PAST }), NOW).state.kind).toBe('active');
  });

  it('deleted wins over locked', () => {
    expect(deriveStatus(user('a', { deleted: true, lockedUntil: FUTURE }), NOW).state.kind).toBe('deleted');
  });

  it('carries the admin flag beside any state', () => {
    expect(deriveStatus(user('a', { isAdmin: true, lockedUntil: FUTURE }), NOW).isAdmin).toBe(true);
  });
});

describe('actionFor', () => {
  it('offers lock to an active user and unlock to a locked one', () => {
    expect(actionFor(user('a'), 'me', NOW)).toBe('lock');
    expect(actionFor(user('a', { lockedUntil: FUTURE }), 'me', NOW)).toBe('unlock');
  });

  it('offers lock again once an old lock has expired', () => {
    expect(actionFor(user('a', { lockedUntil: PAST }), 'me', NOW)).toBe('lock');
  });

  it('offers nothing for an admin', () => {
    expect(actionFor(user('a', { isAdmin: true }), 'me', NOW)).toBeNull();
  });

  it('offers nothing for yourself', () => {
    expect(actionFor(user('me'), 'me', NOW)).toBeNull();
  });

  it('offers nothing for a deleted account', () => {
    expect(actionFor(user('a', { deleted: true }), 'me', NOW)).toBeNull();
  });
});

describe('flattenAccountPages', () => {
  it('keeps order across pages and drops a repeated user', () => {
    const rows = flattenAccountPages([
      { items: [user('a'), user('b')], nextCursor: 'c1' },
      { items: [user('b', { displayName: 'dup' }), user('c')], nextCursor: null },
    ]);
    expect(rows.map((r) => r.userId)).toEqual(['a', 'b', 'c']);
    expect(rows[1]?.displayName).toBe('B');
  });

  it('is empty for no pages', () => {
    expect(flattenAccountPages([])).toEqual([]);
  });
});

describe('small helpers', () => {
  it('accountLabel falls back to the email', () => {
    expect(accountLabel({ displayName: '  ', email: 'e@x.test' })).toBe('e@x.test');
    expect(accountLabel({ displayName: ' Ann ', email: 'e@x.test' })).toBe('Ann');
  });

  it('searchParam and reasonParam trim and omit blanks', () => {
    expect(searchParam('  an ')).toBe('an');
    expect(searchParam('   ')).toBeUndefined();
    expect(reasonParam(' spam ')).toBe('spam');
    expect(reasonParam('')).toBeUndefined();
  });

  it('classifyActionError maps 409, 404 and the rest', () => {
    expect(classifyActionError({ code: 'CONFLICT', message: '', status: 409 })).toBe('conflict');
    expect(classifyActionError({ code: 'NOT_FOUND', message: '', status: 404 })).toBe('notFound');
    expect(classifyActionError({ code: 'NETWORK', message: '' })).toBe('generic');
  });
});

const deletion = (extra: Partial<AccountDeletionDto> = {}): AccountDeletionDto => ({
  status: 'in_progress',
  steps: { chat: 'done', analytics: 'pending', notification: 'failed', media: 'pending' },
  blockedReason: null,
  requestedAt: '2026-10-03T00:00:00Z',
  completedAt: null,
  requestedBy: 'admin',
  ...extra,
});

describe('canDeleteAccount', () => {
  it('offers delete to an ordinary live account', () => {
    expect(canDeleteAccount(user('a'), 'me')).toBe(true);
    expect(canDeleteAccount(user('a', { lockedUntil: FUTURE }), 'me')).toBe(true);
  });

  it('not for an admin, yourself, a deleted account or one with a deletion', () => {
    expect(canDeleteAccount(user('a', { isAdmin: true }), 'me')).toBe(false);
    expect(canDeleteAccount(user('me'), 'me')).toBe(false);
    expect(canDeleteAccount(user('a', { deleted: true }), 'me')).toBe(false);
    expect(canDeleteAccount(user('a', { deletion: deletion() }), 'me')).toBe(false);
  });
});

describe('canRetryDeletion', () => {
  it('only for a blocked deletion', () => {
    expect(
      canRetryDeletion(user('a', { deleted: true, deletion: deletion({ status: 'blocked' }) }), 'me'),
    ).toBe(true);
    expect(canRetryDeletion(user('a', { deletion: deletion() }), 'me')).toBe(false);
    expect(canRetryDeletion(user('a'), 'me')).toBe(false);
  });

  it('never for an admin or yourself', () => {
    const blocked = deletion({ status: 'blocked' });
    expect(canRetryDeletion(user('a', { isAdmin: true, deletion: blocked }), 'me')).toBe(false);
    expect(canRetryDeletion(user('me', { deletion: blocked }), 'me')).toBe(false);
  });
});

describe('deletion view', () => {
  it('badge is the status, or null without a deletion', () => {
    expect(deletionBadge(null)).toBeNull();
    expect(deletionBadge(deletion({ status: 'completed' }))).toBe('completed');
  });

  it('step rows follow the contract order', () => {
    expect(deletionStepRows(deletion())).toEqual([
      { step: 'chat', state: 'done' },
      { step: 'analytics', state: 'pending' },
      { step: 'notification', state: 'failed' },
      { step: 'media', state: 'pending' },
    ]);
  });
});
