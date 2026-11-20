import { appError, createMemoryRateCounter, createRateLimiter, ErrorCode, ok } from '@ott/kernel';
import type { Clock } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  createFriendsOnlineSource,
  FRIENDS_CACHE_TTL_MS,
  ONLINE_CACHE_TTL_MS,
} from '@chat/application/friends-online-source.js';
import { readFriendsOnline } from '@chat/application/read-friends-online.js';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import { FakeFriendPresenceReader } from '@chat/tests/unit/people-fakes.js';
import { FakeConnectionRepository } from '@chat/tests/unit/fakes.js';

const T0 = new Date('2026-01-01T00:10:00.000Z').getTime();

const movingClock = (): Clock & { advance(ms: number): void } => {
  let t = T0;
  return { now: () => new Date(t), advance: (ms) => void (t += ms) };
};

const heartbeatAgo = (ms: number): Date => new Date(T0 - ms);

function setup() {
  const clock = movingClock();
  const friends = new FakeFriendPresenceReader();
  const connections = new FakeConnectionRepository();
  const source = createFriendsOnlineSource({ friends, connections, clock });
  return { clock, friends, connections, source };
}

// FR-3.10, D-181, D-182
describe('readFriendsOnline', () => {
  it('returns the caller’s friends that are online — and nobody else, however online they are', async () => {
    const { friends, connections, source } = setup();
    friends.seed('me', ['an', 'binh', 'chi']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(30_000));
    connections.seedConnection('chi', 'c-chi', heartbeatAgo(30_000));
    connections.seedConnection('stranger', 'c-s', heartbeatAgo(1_000)); // online, not my friend

    const result = await readFriendsOnline({ source }, { callerId: 'me' });

    expect(result).toEqual(ok(['an', 'chi']));
  });

  it('applies the 2-minute window of FR-3.4: a heartbeat 3 minutes old is offline', async () => {
    const { friends, connections, source } = setup();
    friends.seed('me', ['an', 'binh']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(119_000));
    connections.seedConnection('binh', 'c-binh', heartbeatAgo(180_000));

    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));
  });

  it('is empty for a person with no eligible friends, without reading who is connected', async () => {
    const { connections, source } = setup();
    connections.seedConnection('stranger', 'c-s', heartbeatAgo(1_000));

    expect(await readFriendsOnline({ source }, { callerId: 'loner' })).toEqual(ok([]));
    expect(connections.onlineScans).toBe(0);
  });

  it('reads only the caller’s friends: a friend of someone else is never in the answer', async () => {
    const { friends, connections, source } = setup();
    friends.seed('me', ['an']).seed('other', ['binh']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));
    connections.seedConnection('binh', 'c-binh', heartbeatAgo(1_000));

    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));
    expect(friends.calls).toEqual(['me']);
  });

  it('a friend the reader excluded (blocked or hiding) stays out even while online', async () => {
    const { friends, connections, source } = setup();
    friends.seed('me', ['an']); // the reader already dropped binh: blocked / hiding
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));
    connections.seedConnection('binh', 'c-binh', heartbeatAgo(1_000));

    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));
  });

  it('answers with the failure when the friend list cannot be read, and does not cache it', async () => {
    const { friends, source } = setup();
    friends.failing = true;
    const failed = await readFriendsOnline({ source }, { callerId: 'me' });
    expect(failed.ok).toBe(false);

    friends.failing = false;
    friends.seed('me', []);
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok([]));
  });

  it('answers with the failure when the connections cannot be read', async () => {
    const { friends, connections, source } = setup();
    friends.seed('me', ['an']);
    connections.listOnlineResult = { ok: false, error: appError(ErrorCode.Internal, 'dynamo down') };

    const result = await readFriendsOnline({ source }, { callerId: 'me' });

    expect(result.ok).toBe(false);
  });

  it('is rate limited per user with chat.presenceFriends, before anything is read', async () => {
    const { clock, friends, source } = setup();
    friends.seed('me', ['an']);
    const limiter = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock,
      rules: { 'chat.presenceFriends': { limit: 2, windowSec: 60 } },
    });

    expect((await readFriendsOnline({ source, limiter }, { callerId: 'me' })).ok).toBe(true);
    expect((await readFriendsOnline({ source, limiter }, { callerId: 'me' })).ok).toBe(true);
    const third = await readFriendsOnline({ source, limiter }, { callerId: 'me' });

    expect(third.ok).toBe(false);
    if (!third.ok) expect(third.error.code).toBe(ErrorCode.RateLimited);
    // another person has their own budget
    expect((await readFriendsOnline({ source, limiter }, { callerId: 'you' })).ok).toBe(true);
  });

  it('has a generous default rule of 120 a minute', () => {
    expect(CHAT_RATE_DEFAULTS['chat.presenceFriends']).toEqual({ limit: 120, windowSec: 60 });
  });
});

describe('the caches (D-182)', () => {
  it('reads who is connected ONCE for every caller inside 15 s, not once per person or per friend', async () => {
    const { friends, connections, source } = setup();
    for (let i = 0; i < 20; i += 1) friends.seed(`u${i}`, ['an', 'binh', 'chi']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));

    await Promise.all(
      Array.from({ length: 20 }, (_, i) => readFriendsOnline({ source }, { callerId: `u${i}` })),
    );

    expect(connections.onlineScans).toBe(1);
  });

  it('reads it again once 15 s have passed — and not a moment before', async () => {
    const { clock, friends, connections, source } = setup();
    friends.seed('me', ['an']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));

    await readFriendsOnline({ source }, { callerId: 'me' });
    clock.advance(ONLINE_CACHE_TTL_MS - 1);
    await readFriendsOnline({ source }, { callerId: 'me' });
    expect(connections.onlineScans).toBe(1);

    clock.advance(1);
    await readFriendsOnline({ source }, { callerId: 'me' });
    expect(connections.onlineScans).toBe(2);
  });

  it('shows a friend who connected after the read only once the 15 s cache has expired', async () => {
    const { clock, friends, connections, source } = setup();
    friends.seed('me', ['an', 'binh']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));

    connections.seedConnection('binh', 'c-binh', new Date(clock.now().getTime()));
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));

    clock.advance(ONLINE_CACHE_TTL_MS);
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an', 'binh']));
  });

  it('keeps a person’s friend list for 60 s, then reads it again', async () => {
    const { clock, friends, source } = setup();
    friends.seed('me', ['an']);

    await readFriendsOnline({ source }, { callerId: 'me' });
    clock.advance(FRIENDS_CACHE_TTL_MS - 1);
    await readFriendsOnline({ source }, { callerId: 'me' });
    expect(friends.calls).toEqual(['me']);

    clock.advance(1);
    await readFriendsOnline({ source }, { callerId: 'me' });
    expect(friends.calls).toEqual(['me', 'me']);
  });

  it('after the minute, a friendship that ended (or a new block) takes effect', async () => {
    const { clock, friends, connections, source } = setup();
    friends.seed('me', ['an']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));

    friends.seed('me', []); // a block arrived
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an'])); // known limit: up to 60 s

    clock.advance(FRIENDS_CACHE_TTL_MS);
    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok([]));
  });

  it('keeps people apart: one person’s cached list is never served to another', async () => {
    const { friends, connections, source } = setup();
    friends.seed('me', ['an']).seed('you', ['binh']);
    connections.seedConnection('an', 'c-an', heartbeatAgo(1_000));
    connections.seedConnection('binh', 'c-binh', heartbeatAgo(1_000));

    expect(await readFriendsOnline({ source }, { callerId: 'me' })).toEqual(ok(['an']));
    expect(await readFriendsOnline({ source }, { callerId: 'you' })).toEqual(ok(['binh']));
  });
});
