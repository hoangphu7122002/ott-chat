import { describe, expect, it } from 'vitest';
import type { ApiError } from '@web/api';
import type { FriendRequestDto, FriendshipState } from '@web/modules/people/types';
import {
  blockAwareErrorText,
  incomingBadge,
  isBlockedRefusal,
  isNotFriendsRefusal,
  pendingRequestWith,
  profileActions,
  searchRowOffer,
} from './people';

describe('profileActions', () => {
  it.each<[FriendshipState, readonly string[]]>([
    ['none', ['addFriend', 'block']],
    ['outgoing', ['cancelRequest', 'block']],
    ['incoming', ['acceptRequest', 'declineRequest', 'block']],
    ['friends', ['message', 'unfriend', 'block']],
    ['blocked_by_me', ['unblock']],
  ])('%s → %j', (state, actions) => {
    expect(profileActions(state)).toEqual(actions);
  });

  it('offers exactly one of block / unblock in every state', () => {
    for (const state of ['none', 'outgoing', 'incoming', 'friends', 'blocked_by_me'] as const) {
      const actions = profileActions(state);
      expect(actions.includes('block') !== actions.includes('unblock')).toBe(true);
    }
  });

  it('offers Message only to friends', () => {
    for (const state of ['none', 'outgoing', 'incoming', 'blocked_by_me'] as const) {
      expect(profileActions(state)).not.toContain('message');
    }
  });
});

const request = (over: Partial<FriendRequestDto>): FriendRequestDto => ({
  id: 'fr-1',
  fromUserId: 'me',
  toUserId: 'u2',
  status: 'pending',
  createdAt: '2026-09-28T00:00:00.000Z',
  other: { id: 'u2', displayName: 'Bình', avatarUrl: null },
  ...over,
});

describe('pendingRequestWith', () => {
  it('finds the pending request either way round', () => {
    expect(pendingRequestWith([request({})], 'u2')?.id).toBe('fr-1');
    expect(pendingRequestWith([request({ fromUserId: 'u2', toUserId: 'me' })], 'u2')?.id).toBe('fr-1');
  });

  it('ignores anything that is not pending, and other people', () => {
    expect(pendingRequestWith([request({ status: 'declined' })], 'u2')).toBeUndefined();
    expect(pendingRequestWith([request({})], 'u3')).toBeUndefined();
    expect(pendingRequestWith(undefined, 'u2')).toBeUndefined();
  });
});

describe('incomingBadge', () => {
  it('is nothing at zero', () => {
    expect(incomingBadge(0)).toBeNull();
    expect(incomingBadge(-1)).toBeNull();
    expect(incomingBadge(Number.NaN)).toBeNull();
  });
  it('is the count, capped at 99+', () => {
    expect(incomingBadge(1)).toBe('1');
    expect(incomingBadge(99)).toBe('99');
    expect(incomingBadge(100)).toBe('99+');
  });
});

const blocked: ApiError = {
  code: 'FORBIDDEN',
  message: 'blocked',
  status: 403,
  detail: { reason: 'BLOCKED' },
};

describe('isBlockedRefusal', () => {
  it('is a 403 whose detail says BLOCKED', () => {
    expect(isBlockedRefusal(blocked)).toBe(true);
  });
  it('is not any other 403, nor a BLOCKED reason on another status', () => {
    expect(isBlockedRefusal({ code: 'FORBIDDEN', message: 'not a member', status: 403 })).toBe(false);
    expect(isBlockedRefusal({ ...blocked, detail: { reason: 'MODERATION' } })).toBe(false);
    expect(isBlockedRefusal({ ...blocked, status: 400 })).toBe(false);
    expect(isBlockedRefusal({ code: 'NETWORK', message: 'x', clientText: 'network' })).toBe(false);
  });
});

describe('blockAwareErrorText', () => {
  it('says the neutral sentence for a block, never the server message', () => {
    expect(blockAwareErrorText(blocked)).toEqual({ key: 'people.blockedNotice' });
  });
  it('falls through to apiErrorText otherwise', () => {
    expect(blockAwareErrorText({ code: 'FORBIDDEN', message: 'banned term', status: 403 })).toEqual({
      text: 'banned term',
    });
  });
});

const notFriends: ApiError = {
  code: 'FORBIDDEN',
  message: 'you can only message friends',
  status: 403,
  detail: { reason: 'NOT_FRIENDS' },
};

describe('isNotFriendsRefusal (D-157)', () => {
  it('is a 403 whose detail says NOT_FRIENDS', () => {
    expect(isNotFriendsRefusal(notFriends)).toBe(true);
  });
  it('is not a block, another 403, nor the reason on another status', () => {
    expect(isNotFriendsRefusal(blocked)).toBe(false);
    expect(isNotFriendsRefusal({ code: 'FORBIDDEN', message: 'not a member', status: 403 })).toBe(false);
    expect(isNotFriendsRefusal({ ...notFriends, status: 400 })).toBe(false);
  });
  it('a block is still the neutral block sentence, and not-friends has its own', () => {
    expect(blockAwareErrorText(blocked)).toEqual({ key: 'people.blockedNotice' });
    expect(blockAwareErrorText(notFriends)).toEqual({ key: 'people.notFriendsNotice' });
  });
});

describe('searchRowOffer (BUG-001, D-157)', () => {
  it('offers Message only to a friend', () => {
    expect(searchRowOffer(true, undefined)).toEqual({ message: true, add: 'friends' });
  });
  it('offers Add, and no Message, to someone who is not a friend', () => {
    expect(searchRowOffer(false, undefined)).toEqual({ message: false, add: 'add' });
  });
  it('after Add, says the request was sent and still offers no Message', () => {
    expect(searchRowOffer(false, 'pending')).toEqual({ message: false, add: 'requestSent' });
  });
  it('after Add answered into friendship (they had asked first), offers Message', () => {
    expect(searchRowOffer(false, 'accepted')).toEqual({ message: true, add: 'friends' });
  });
});
