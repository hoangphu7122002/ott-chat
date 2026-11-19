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
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
} from '@chat/tests/unit/fakes.js';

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

/** A group: typing in it is never subject to a block (D-120, BUG-012). */
const groupConvo = () =>
  new FakeConversationRepository([
    {
      id: 'convo-1',
      kind: { value: 'group' },
      directKey: null,
      groupName: { value: 'Lớp CO5185' },
      avatarUrl: null,
      ownerId: 'user-1',
      createdAt: new Date('2026-01-01'),
      deletedAt: null,
    },
  ]);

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
      {
        connections,
        memberships,
        poster,
        conversations: groupConvo(),
        clock,
        verifyAccessToken: verifyAsAlice,
      },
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
      {
        connections,
        memberships,
        poster,
        conversations: groupConvo(),
        clock,
        verifyAccessToken: verifyAsAlice,
      },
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
      {
        connections,
        memberships,
        poster,
        conversations: groupConvo(),
        clock,
        verifyAccessToken: verifyAsAlice,
      },
      'conn-1',
      '{ not json',
    );

    expect(response.status).toBe(200);
    expect(posted).toEqual([]);
    expect(connections.heartbeats.map((h) => h.connectionId)).toEqual(['conn-1']);
  });
});

describe('defaultRoute — calls (FR-14.1, D-153)', () => {
  const CALL_ID = '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11';
  const frame = (signal: unknown, extra: Record<string, unknown> = {}) =>
    JSON.stringify({ type: 'call', conversationId: 'convo-1', callId: CALL_ID, signal, ...extra });

  const at = new Date('2026-01-01');
  const member = (userId: string) => ({
    conversationId: 'convo-1',
    userId,
    role: { value: 'member' as const },
    joinedAtSeq: 0,
    lastReadSeq: 0,
    lastDeliveredSeq: 0,
    deletedAt: null,
  });

  async function callDeps(extra: Partial<ChatWsDeps> = {}) {
    const connections = new FakeConnectionRepository();
    await connections.register('user-1', 'conn-1', at);
    await connections.register('user-2', 'conn-2', at);
    const posted: { connectionId: string; frame: unknown }[] = [];
    const poster: ChatWsDeps['poster'] = {
      async post(connectionId, f) {
        posted.push({ connectionId, frame: f });
        return ok(undefined);
      },
    };
    const conversations = new FakeConversationRepository([
      {
        id: 'convo-1',
        kind: { value: 'direct' },
        directKey: 'user-1:user-2',
        groupName: null,
        avatarUrl: null,
        ownerId: null,
        createdAt: at,
        deletedAt: null,
      },
    ]);
    const deps: ChatWsDeps = {
      connections,
      memberships: new FakeMembershipRepository([member('user-1'), member('user-2')]),
      conversations,
      blocks: { blockedBetween: async () => ok(false) },
      poster,
      clock,
      verifyAccessToken: verifyAsAlice,
      ...extra,
    };
    return { deps, posted, connections };
  }

  it('relays an invite to the other person of the pair and records no heartbeat', async () => {
    const { deps, posted, connections } = await callDeps();

    const response = await defaultRoute(deps, 'conn-1', frame({ kind: 'invite', media: 'voice' }));

    expect(response.status).toBe(200);
    expect(posted.map((p) => p.connectionId)).toEqual(['conn-2']);
    expect(connections.heartbeats).toEqual([]);
  });

  it('ignores a userId or a peer the client sends: the sender is the connection, the peer is the conversation', async () => {
    const { deps, posted } = await callDeps();

    await defaultRoute(
      deps,
      'conn-1',
      frame({ kind: 'invite', media: 'voice' }, { fromUserId: 'user-9', toUserId: 'user-9' }),
    );

    expect(posted[0]?.frame).toMatchObject({ fromUserId: 'user-1' });
    expect(JSON.stringify(posted[0]?.frame)).not.toContain('user-9');
  });

  it.each([
    [
      'a callId that is not a UUID',
      JSON.stringify({ type: 'call', conversationId: 'convo-1', callId: 'x', signal: { kind: 'hangup' } }),
    ],
    ['an unknown signal kind', frame({ kind: 'explode' })],
    ['an invite with no media', frame({ kind: 'invite' })],
    ['an oversized SDP', frame({ kind: 'offer', sdp: 'v'.repeat(16_001) })],
    ['an empty SDP', frame({ kind: 'answer', sdp: '' })],
    ['an ICE candidate with a wrong shape', frame({ kind: 'ice', candidate: { candidate: 5 } })],
  ])('drops %s without relaying', async (_name, body) => {
    const { deps, posted } = await callDeps();
    const response = await defaultRoute(deps, 'conn-1', body);
    expect(response.status).toBe(200);
    expect(posted).toEqual([]);
  });

  it('relays the end-of-candidates marker (an empty candidate string)', async () => {
    const { deps, posted } = await callDeps();
    await defaultRoute(deps, 'conn-1', frame({ kind: 'invite', media: 'voice' }));
    posted.length = 0;
    await defaultRoute(deps, 'conn-1', frame({ kind: 'ice', candidate: { candidate: '' } }));
    expect(posted).toHaveLength(1);
  });

  it('the kill switch (D-153): with calls off, every call frame is dropped silently — nothing relayed, nothing answered, 200', async () => {
    const { deps, posted, connections } = await callDeps({ callsEnabled: false });

    for (const signal of [
      { kind: 'invite', media: 'voice' },
      { kind: 'offer', sdp: 'v=0' },
      { kind: 'hangup' },
    ]) {
      const response = await defaultRoute(deps, 'conn-1', frame(signal));
      expect(response.status).toBe(200);
    }

    expect(posted).toEqual([]);
    // Dropped, not treated as a heartbeat either: the frame was recognised and refused.
    expect(connections.heartbeats).toEqual([]);
  });

  it('with calls explicitly on it relays, as it does when the switch is unset', async () => {
    const { deps, posted } = await callDeps({ callsEnabled: true });
    await defaultRoute(deps, 'conn-1', frame({ kind: 'invite', media: 'voice' }));
    expect(posted).toHaveLength(1);
  });

  it('an environment without `conversations` relays nothing and still answers 200', async () => {
    const { deps, posted } = await callDeps();
    const { conversations: _unused, ...rest } = deps;
    void _unused;
    const response = await defaultRoute(rest, 'conn-1', frame({ kind: 'invite', media: 'voice' }));
    expect(response.status).toBe(200);
    expect(posted).toEqual([]);
  });

  it('uses its own, wider frame rule: a burst of candidates is not cut off by `wsFrame`', async () => {
    const guard = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock,
      rules: {
        'chat.wsFrame': { limit: 1, windowSec: 10 },
        'chat.callFrame': { limit: 5, windowSec: 10 },
        'chat.callInvite': { limit: 10, windowSec: 60 },
      },
    });
    const { deps, posted } = await callDeps({ frameGuard: guard });
    await defaultRoute(deps, 'conn-1', frame({ kind: 'invite', media: 'voice' }));
    for (let i = 0; i < 10; i += 1) {
      await defaultRoute(deps, 'conn-1', frame({ kind: 'ice', candidate: { candidate: `c${i}` } }));
    }
    // 1 invite + 4 candidates fit in the call rule's 5; the rest are dropped.
    expect(posted).toHaveLength(5);
  });
});
