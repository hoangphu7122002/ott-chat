import {
  appError,
  createMemoryRateCounter,
  createRateLimiter,
  ErrorCode,
  err,
  fixedClock,
  ok,
} from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import { getFriendsOnline } from '@chat/adapters/inbound/http/handlers/presence.js';
import { matchRoute } from '@ott/platform/http';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { createFriendsOnlineSource } from '@chat/application/friends-online-source.js';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';
import { FakeFriendPresenceReader } from '@chat/tests/unit/people-fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:02:00.000Z'));

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: 'alice', email: 'alice@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

function makeDeps(overrides: Partial<ChatDeps> = {}) {
  const friends = new FakeFriendPresenceReader();
  const connections = new FakeConnectionRepository();
  const deps = withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    friendsOnline: createFriendsOnlineSource({ friends, connections, clock }),
    clock,
    verifyAccessToken,
    ...overrides,
  });
  return { deps, friends, connections };
}

const request = (overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params: {},
  query: {},
  body: undefined,
  ...overrides,
});

// FR-3.10, D-181
describe('getFriendsOnline', () => {
  it('answers { online: [ids] } for the caller’s online friends only', async () => {
    const { deps, friends, connections } = makeDeps();
    friends.seed('alice', ['bob', 'carol']);
    connections.seedConnection('bob', 'c-bob', new Date('2026-01-01T00:01:30.000Z'));
    connections.seedConnection('dave', 'c-dave', new Date('2026-01-01T00:01:59.000Z')); // online, not a friend

    const response = await getFriendsOnline(deps, request());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ online: ['bob'] });
  });

  it('takes the caller from the token and has no way to name anyone else: a query or path parameter is ignored', async () => {
    const { deps, friends, connections } = makeDeps();
    friends.seed('alice', ['bob']).seed('mallory-target', ['dave']);
    connections.seedConnection('bob', 'c-bob', new Date('2026-01-01T00:01:30.000Z'));
    connections.seedConnection('dave', 'c-dave', new Date('2026-01-01T00:01:30.000Z'));

    const response = await getFriendsOnline(
      deps,
      request({ query: { userId: 'mallory-target' }, params: { userId: 'mallory-target' } }),
    );

    expect(response.body).toEqual({ online: ['bob'] });
    expect(friends.calls).toEqual(['alice']);
  });

  it('answers an empty list for a person with no friends online', async () => {
    const { deps } = makeDeps();

    const response = await getFriendsOnline(deps, request());

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ online: [] });
  });

  it('answers 401 without a valid token', async () => {
    const { deps } = makeDeps();

    expect((await getFriendsOnline(deps, request({ headers: {} }))).status).toBe(401);
  });

  it('answers 500 naming the route when the environment has no friends-online source', async () => {
    const { deps } = makeDeps();
    const unconfigured: ChatDeps = Object.fromEntries(
      Object.entries(deps).filter(([key]) => key !== 'friendsOnline'),
    ) as unknown as ChatDeps;

    expect((await getFriendsOnline(unconfigured, request())).status).toBe(500);
  });

  it('answers 429 once chat.presenceFriends is spent', async () => {
    const limiter = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock,
      rules: { 'chat.presenceFriends': { limit: 1, windowSec: 60 } },
    });
    const { deps } = makeDeps({ limiter });

    expect((await getFriendsOnline(deps, request())).status).toBe(200);
    expect((await getFriendsOnline(deps, request())).status).toBe(429);
  });
});

describe('the route table', () => {
  it('serves /presence/friends with its own handler: "friends" is never read as a user id', () => {
    const friends = matchRoute(chatApp.routes, 'get', '/presence/friends');
    const someone = matchRoute(chatApp.routes, 'get', '/presence/0192f2e0-0000-7000-8000-000000000000');

    expect(friends?.route.path).toBe('/presence/friends');
    expect(friends?.params).toEqual({});
    expect(someone?.route.path).toBe('/presence/:userId');
  });
});
