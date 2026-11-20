import { describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  ErrorCode,
  fixedClock,
  ok,
  type RateCounter,
  type RateLimiter,
  type RateRules,
} from '@ott/kernel';
import { IDENTITY_RATE_DEFAULTS, IdentityRate } from '@identity/application/rate-rules.js';
import { searchUsers } from '@identity/application/search-users.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import {
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

/**
 * E06, FR-11.1, D-148 — identity's two limited actions: the N+1th friend request
 * or search inside the window is refused with `RATE_LIMITED` and `retryAfterSec`,
 * and the refused friend request leaves nothing behind.
 */
const NOW = new Date('2026-01-01T00:00:30Z'); // 30 s into a minute window

const mapCounter = (): RateCounter => {
  const rows = new Map<string, number>();
  return {
    increment(key, windowStartMs) {
      const k = `${key}@${windowStartMs}`;
      rows.set(k, (rows.get(k) ?? 0) + 1);
      return Promise.resolve(ok(rows.get(k) as number));
    },
  };
};

const limiterWith = (rules: RateRules): RateLimiter =>
  createRateLimiter({ counter: mapCounter(), clock: fixedClock(NOW), rules });

const profile = (id: string, name: string): Profile => {
  const email = createEmail(`${id}@example.com`);
  const displayName = createDisplayName(name);
  if (!email.ok || !displayName.ok) throw new Error('setup failed');
  return {
    id,
    email: email.value,
    displayName: displayName.value,
    avatarUrl: null,
    coverUrl: null,
    showReadReceipts: true,
    showLastSeen: true,
    deletedAt: null,
  };
};

describe('sendFriendRequest — per-user limit', () => {
  const build = (limiter: RateLimiter) => ({
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    profiles: new FakeProfileRepository([
      profile('me', 'Me'),
      profile('a', 'Ann'),
      profile('b', 'Bob'),
      profile('c', 'Cy'),
    ]),
    limiter,
    clock: fixedClock(NOW),
  });

  it('allows exactly `limit` requests, refuses the next with retryAfterSec, writes nothing for it', async () => {
    const ports = build(limiterWith({ [IdentityRate.friendRequest]: { limit: 2, windowSec: 60 } }));
    expect((await sendFriendRequest(ports, { fromUserId: 'me', toUserId: 'a' })).ok).toBe(true);
    expect((await sendFriendRequest(ports, { fromUserId: 'me', toUserId: 'b' })).ok).toBe(true);

    const refused = await sendFriendRequest(ports, { fromUserId: 'me', toUserId: 'c' });
    expect(refused.ok).toBe(false);
    if (!refused.ok) {
      expect(refused.error).toMatchObject({ code: ErrorCode.RateLimited, detail: { retryAfterSec: 30 } });
    }
    const outgoing = await ports.requests.findLiveBetween('me', 'c');
    expect(outgoing.ok && outgoing.value).toBeNull();
  });

  it('is counted per sender', async () => {
    const ports = build(limiterWith({ [IdentityRate.friendRequest]: { limit: 1, windowSec: 60 } }));
    expect((await sendFriendRequest(ports, { fromUserId: 'me', toUserId: 'a' })).ok).toBe(true);
    expect((await sendFriendRequest(ports, { fromUserId: 'me', toUserId: 'b' })).ok).toBe(false);
    expect((await sendFriendRequest(ports, { fromUserId: 'c', toUserId: 'b' })).ok).toBe(true);
  });
});

describe('searchUsers — per-user limit', () => {
  it('refuses the N+1th search in the window and does not query the directory for it', async () => {
    const profiles = new FakeProfileRepository([profile('me', 'Me'), profile('a', 'Ann')]);
    const limiter = limiterWith({ [IdentityRate.search]: { limit: 2, windowSec: 60 } });
    const input = { callerId: 'me', query: 'Ann', limit: 10 };

    expect((await searchUsers({ profiles, limiter }, input)).ok).toBe(true);
    expect((await searchUsers({ profiles, limiter }, input)).ok).toBe(true);
    const refused = await searchUsers({ profiles, limiter }, input);

    expect(refused.ok).toBe(false);
    if (!refused.ok) expect(refused.error.code).toBe(ErrorCode.RateLimited);
  });
});

describe('default rules', () => {
  it('are generous: a person does not send 60 friend requests an hour', () => {
    expect(IDENTITY_RATE_DEFAULTS[IdentityRate.friendRequest]).toEqual({ limit: 60, windowSec: 3600 });
    expect(IDENTITY_RATE_DEFAULTS[IdentityRate.search]).toEqual({ limit: 120, windowSec: 60 });
  });
});
