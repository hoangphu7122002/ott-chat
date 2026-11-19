import { describe, expect, it } from 'vitest';
import {
  createRateLimiter,
  ErrorCode,
  fixedClock,
  ok,
  type RateCounter,
  type RateLimiter,
} from '@ott/kernel';
import { IdentityRate } from '@identity/application/rate-rules.js';
import { respondToFriendRequest } from '@identity/application/respond-to-friend-request.js';
import { sendFriendRequest } from '@identity/application/send-friend-request.js';
import { suggestPeople } from '@identity/application/suggest-people.js';
import {
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';
import { clock, profile } from '@identity/tests/unit/support.js';

/**
 * FR-1.15, D-160: friends of my friends, most mutual first. The fake models the
 * ranking and the friend / pending exclusions; blocks and deleted accounts in the
 * real query are the integration test's.
 */
const NAMES = ['me', 'f1', 'f2', 'f3', 'x', 'y', 'z', 'ghost'] as const;

const setup = () => {
  const requests = new FakeFriendRequestRepository();
  const blocks = new FakeBlockRepository();
  const profiles = new FakeProfileRepository([
    ...NAMES.filter((id) => id !== 'ghost').map((id) => profile(id, id.toUpperCase())),
    profile('ghost', 'Ghost', new Date('2026-01-01')),
  ]);
  const ports = { requests, blocks, profiles, clock };
  const befriend = async (a: string, b: string) => {
    const sent = await sendFriendRequest(ports, { fromUserId: a, toUserId: b });
    if (!sent.ok) throw new Error(sent.error.message);
    await respondToFriendRequest(ports, {
      callerId: b,
      requestId: sent.value.request.id,
      response: 'accepted',
    });
  };
  const suggest = (limit = 20, limiter?: RateLimiter) =>
    suggestPeople({ requests, profiles, limiter }, { callerId: 'me', limit });
  return { ...ports, befriend, suggest };
};

describe('suggestPeople (FR-1.15)', () => {
  it('ranks friends of friends by how many friends they share, most first', async () => {
    const { befriend, suggest } = setup();
    for (const f of ['f1', 'f2', 'f3']) await befriend('me', f);
    await befriend('f1', 'x');
    await befriend('f2', 'x');
    await befriend('f3', 'x');
    await befriend('f1', 'y');
    await befriend('f2', 'y');
    await befriend('f3', 'z');

    const result = await suggest();

    expect(result.ok && result.value.map((s) => [s.profile.id, s.mutualCount])).toEqual([
      ['x', 3],
      ['y', 2],
      ['z', 1],
    ]);
  });

  it('never suggests me, my friends, or anyone with a pending request either way', async () => {
    const { befriend, requests, clock: now, suggest } = setup();
    await befriend('me', 'f1');
    await befriend('me', 'f2');
    await befriend('f1', 'f2'); // a friend of a friend, but already my friend
    await befriend('f1', 'x');
    await befriend('f1', 'y');
    await befriend('f1', 'z');
    await requests.create('r-1', 'me', 'x', now.now()); // I asked x
    await requests.create('r-2', 'y', 'me', now.now()); // y asked me

    const result = await suggest();

    expect(result.ok && result.value.map((s) => s.profile.id)).toEqual(['z']);
  });

  it('suggests again someone whose request was declined or cancelled', async () => {
    const { befriend, requests, suggest } = setup();
    await befriend('me', 'f1');
    await befriend('f1', 'x');
    const asked = await requests.create('r-1', 'me', 'x', new Date());
    if (!asked.ok) throw new Error('setup');
    await requests.respond('r-1', 'declined', new Date());

    const result = await suggest();

    expect(result.ok && result.value.map((s) => s.profile.id)).toEqual(['x']);
  });

  it('skips a candidate whose profile is gone', async () => {
    const { befriend, requests, suggest } = setup();
    await befriend('me', 'f1');
    for (const id of ['x', 'y']) await befriend('f1', id);
    // `sendFriendRequest` refuses a deleted account, so the row is written as it stood before the deletion.
    await requests.create('r-ghost', 'f1', 'ghost', new Date());
    await requests.respond('r-ghost', 'accepted', new Date());

    const all = await suggest();
    expect(all.ok && all.value.map((s) => s.profile.id).sort()).toEqual(['x', 'y']);
  });

  it('honours the limit', async () => {
    const { befriend, suggest } = setup();
    await befriend('me', 'f1');
    for (const id of ['x', 'y', 'z']) await befriend('f1', id);

    const one = await suggest(2);
    expect(one.ok && one.value).toHaveLength(2);
  });

  it('is empty for someone with no friends, and carries no email', async () => {
    const { befriend, suggest } = setup();
    const none = await suggest();
    expect(none.ok && none.value).toEqual([]);

    await befriend('me', 'f1');
    await befriend('f1', 'x');
    const some = await suggest();
    expect(JSON.stringify(some.ok && some.value.map((s) => s.profile.id))).not.toContain('@');
  });

  it('refuses the N+1th call in the window as RATE_LIMITED', async () => {
    const rows = new Map<string, number>();
    const counter: RateCounter = {
      increment(key, windowStartMs) {
        const k = `${key}@${windowStartMs}`;
        rows.set(k, (rows.get(k) ?? 0) + 1);
        return Promise.resolve(ok(rows.get(k) as number));
      },
    };
    const limiter = createRateLimiter({
      counter,
      clock: fixedClock(new Date('2026-01-01T00:00:30Z')),
      rules: { [IdentityRate.suggestions]: { limit: 1, windowSec: 60 } },
    });
    const { suggest } = setup();

    expect((await suggest(20, limiter)).ok).toBe(true);
    const refused = await suggest(20, limiter);
    expect(!refused.ok && refused.error.code).toBe(ErrorCode.RateLimited);
  });
});
