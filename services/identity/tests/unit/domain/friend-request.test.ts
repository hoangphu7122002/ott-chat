import { describe, expect, it } from 'vitest';
import {
  friendshipFor,
  isLive,
  otherParty,
  parseFriendRequestStatus,
  type FriendRequest,
} from '@identity/domain/friend-request.js';
import { BLOCKED_REASON, blockedError } from '@identity/domain/block.js';
import { BLOCKED_REASON as CONTRACT_BLOCKED_REASON } from '@identity/contract/api/people.js';

const request = (overrides: Partial<FriendRequest> = {}): FriendRequest => ({
  id: 'r1',
  fromUserId: 'an',
  toUserId: 'binh',
  status: 'pending',
  createdAt: new Date('2026-01-01T00:00:00Z'),
  respondedAt: null,
  deletedAt: null,
  ...overrides,
});

describe('parseFriendRequestStatus', () => {
  it('accepts the four statuses and nothing else (the list the database does not check, D-105)', () => {
    for (const status of ['pending', 'accepted', 'declined', 'cancelled']) {
      expect(parseFriendRequestStatus(status)).toEqual({ ok: true, value: status });
    }
    const bad = parseFriendRequestStatus('acepted');
    expect(!bad.ok && bad.error.code).toBe('INVALID');
  });
});

describe('isLive', () => {
  it('is pending or accepted, and not ended', () => {
    expect(isLive(request())).toBe(true);
    expect(isLive(request({ status: 'accepted' }))).toBe(true);
    expect(isLive(request({ status: 'declined' }))).toBe(false);
    expect(isLive(request({ status: 'cancelled' }))).toBe(false);
    expect(isLive(request({ status: 'accepted', deletedAt: new Date() }))).toBe(false);
  });
});

describe('otherParty', () => {
  it('is the other side, or null for a stranger', () => {
    expect(otherParty(request(), 'an')).toBe('binh');
    expect(otherParty(request(), 'binh')).toBe('an');
    expect(otherParty(request(), 'chi')).toBeNull();
  });
});

describe('friendshipFor', () => {
  it('maps each live state from the viewer’s side', () => {
    expect(friendshipFor('an', null, false)).toBe('none');
    expect(friendshipFor('an', request(), false)).toBe('outgoing');
    expect(friendshipFor('binh', request(), false)).toBe('incoming');
    expect(friendshipFor('an', request({ status: 'accepted' }), false)).toBe('friends');
    expect(friendshipFor('an', request({ status: 'declined' }), false)).toBe('none');
  });

  it('a block by the viewer wins over everything', () => {
    expect(friendshipFor('an', request({ status: 'accepted' }), true)).toBe('blocked_by_me');
  });
});

describe('blockedError', () => {
  it('is 403-shaped FORBIDDEN with detail.reason BLOCKED, naming neither side', () => {
    expect(blockedError()).toEqual({
      code: 'FORBIDDEN',
      message: 'not available between these users',
      detail: { reason: 'BLOCKED' },
    });
  });

  it('carries the reason the contract publishes', () => {
    expect(BLOCKED_REASON).toBe(CONTRACT_BLOCKED_REASON);
  });
});
