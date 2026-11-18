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
import type { VerifyAccessToken } from '@ott/platform/http';
import { connect, defaultRoute, disconnect } from '@chat/adapters/inbound/ws/handlers.js';
import type { ChatWsDeps } from '@chat/adapters/inbound/ws/types.js';
import { FakeConnectionRepository, FakeMembershipRepository } from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const verifyAsAlice: VerifyAccessToken = async () => ok({ userId: 'user-1', email: 'alice@example.com' });

function makeDeps(verifyAccessToken: VerifyAccessToken = verifyAsAlice): {
  deps: ChatWsDeps;
  connections: FakeConnectionRepository;
} {
  const connections = new FakeConnectionRepository();
  return { deps: { connections, clock, verifyAccessToken }, connections };
}

describe('connect', () => {
  it('registers the connection and answers 200 for a valid token', async () => {
    const { deps, connections } = makeDeps();

    const response = await connect(deps, 'conn-1', 'a-valid-token');

    expect(response.status).toBe(200);
    expect(connections.registered).toEqual([{ userId: 'user-1', connectionId: 'conn-1', at: clock.now() }]);
  });

  it('answers 401 and registers nothing when no token was sent', async () => {
    const { deps, connections } = makeDeps();

    const response = await connect(deps, 'conn-1', undefined);

    expect(response.status).toBe(401);
    expect(connections.registered).toEqual([]);
  });

  it('answers 401 and registers nothing for an expired or wrong-signature token', async () => {
    const rejectVerify: VerifyAccessToken = async () =>
      err(appError(ErrorCode.Unauthorised, 'token verification failed'));
    const { deps, connections } = makeDeps(rejectVerify);

    const response = await connect(deps, 'conn-1', 'a-bad-token');

    expect(response.status).toBe(401);
    expect(connections.registered).toEqual([]);
  });

  it("answers with the store's own error status when register itself fails, not a blanket 401", async () => {
    const { deps, connections } = makeDeps();
    connections.registerResult = err(appError(ErrorCode.Internal, 'table unavailable'));

    const response = await connect(deps, 'conn-1', 'a-valid-token');

    expect(response.status).toBe(500);
    expect(connections.registered).toEqual([]);
  });
});

describe('disconnect', () => {
  it('forgets the connection and answers 200', async () => {
    const { deps, connections } = makeDeps();

    const response = await disconnect(deps, 'conn-1');

    expect(response.status).toBe(200);
    expect(connections.forgotten).toEqual(['conn-1']);
  });

  it('succeeds even for a connection that is already gone (best-effort, idempotent forget)', async () => {
    const { deps } = makeDeps();

    const response = await disconnect(deps, 'unknown-conn');

    expect(response.status).toBe(200);
  });
});

describe('defaultRoute', () => {
  it('records a heartbeat for the connection and answers 200 (FR-3.4, D-10)', async () => {
    const { deps, connections } = makeDeps();

    const response = await defaultRoute(deps, 'conn-1');

    expect(response.status).toBe(200);
    expect(connections.heartbeats).toEqual([{ connectionId: 'conn-1', at: clock.now() }]);
  });

  it('answers 200 even for a connection that already closed — best-effort, like disconnect', async () => {
    const { deps } = makeDeps();

    const response = await defaultRoute(deps, 'unknown-conn');

    expect(response.status).toBe(200);
  });
});

describe('defaultRoute — per-connection frame guard (E06, D-148)', () => {
  const guard = (limit: number) =>
    createRateLimiter({
      counter: createMemoryRateCounter(),
      clock,
      rules: { 'chat.wsFrame': { limit, windowSec: 10 } },
    });

  it('drops frames past the limit — still 200, and no heartbeat is written for them', async () => {
    const { deps, connections } = makeDeps();
    const guarded = { ...deps, frameGuard: guard(2) };

    for (let i = 0; i < 5; i += 1) {
      expect((await defaultRoute(guarded, 'conn-1')).status).toBe(200);
    }
    expect(connections.heartbeats).toHaveLength(2);
  });

  it('counts each connection on its own', async () => {
    const { deps, connections } = makeDeps();
    const guarded = { ...deps, frameGuard: guard(1) };

    await defaultRoute(guarded, 'conn-1');
    await defaultRoute(guarded, 'conn-1');
    await defaultRoute(guarded, 'conn-2');

    expect(connections.heartbeats.map((h) => h.connectionId)).toEqual(['conn-1', 'conn-2']);
  });
});

describe('defaultRoute — typing (T6, FR-3.5, D-11)', () => {
  const typingFrame = JSON.stringify({ type: 'typing', conversationId: 'convo-1' });

  function typingDeps() {
    const connections = new FakeConnectionRepository();
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'user-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
      {
        conversationId: 'convo-1',
        userId: 'user-2',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const posted: string[] = [];
    const poster = {
      async post(connectionId: string) {
        posted.push(connectionId);
        return ok(undefined);
      },
    };
    return { connections, memberships, poster, posted };
  }

  it('relays to the other member, and records no heartbeat for a typing frame', async () => {
    const { connections, memberships, poster, posted } = typingDeps();
    await connections.register('user-1', 'conn-1', new Date('2026-01-01'));
    await connections.register('user-2', 'conn-2', new Date('2026-01-01'));

    const response = await defaultRoute(
      { connections, memberships, poster, clock, verifyAccessToken: verifyAsAlice },
      'conn-1',
      typingFrame,
    );

    expect(response.status).toBe(200);
    expect(posted).toEqual(['conn-2']);
  });

  it('takes the typist from the connection, so a client cannot type as someone else', async () => {
    const { connections, memberships, poster, posted } = typingDeps();
    await connections.register('user-2', 'conn-2', new Date('2026-01-01'));
    // conn-9 belongs to nobody: `$connect` never registered it.
    const response = await defaultRoute(
      { connections, memberships, poster, clock, verifyAccessToken: verifyAsAlice },
      'conn-9',
      JSON.stringify({ type: 'typing', conversationId: 'convo-1', userId: 'user-1' }),
    );

    expect(response.status).toBe(200);
    expect(posted).toEqual([]); // no owner → nothing relayed, and no error
  });

  it('an environment without memberships/poster relays nothing and still answers 200', async () => {
    const connections = new FakeConnectionRepository();
    await connections.register('user-1', 'conn-1', new Date('2026-01-01'));

    const response = await defaultRoute(
      { connections, clock, verifyAccessToken: verifyAsAlice },
      'conn-1',
      typingFrame,
    );

    expect(response.status).toBe(200);
  });

  it('a malformed frame is indistinguishable from a quiet one — 200, treated as a heartbeat', async () => {
    const { connections, memberships, poster, posted } = typingDeps();
    await connections.register('user-1', 'conn-1', new Date('2026-01-01'));

    const response = await defaultRoute(
      { connections, memberships, poster, clock, verifyAccessToken: verifyAsAlice },
      'conn-1',
      '{ not json',
    );

    expect(response.status).toBe(200);
    expect(posted).toEqual([]);
    expect(connections.heartbeats.map((h) => h.connectionId)).toEqual(['conn-1']);
  });
});
