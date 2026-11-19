import { describe, expect, it } from 'vitest';
import {
  createMemoryRateCounter,
  createRateLimiter,
  fixedClock,
  ok,
  type AppError,
  type Result,
} from '@ott/kernel';
import type { CallSignalDto } from '@chat/contract/api/call.js';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import type { BlockChecker, ConnectionPoster } from '@chat/application/ports.js';
import { CHAT_RATE_DEFAULTS } from '@chat/application/rate-rules.js';
import {
  CALL_ROUTE_TTL_MS,
  createCallRouteCache,
  createMemoryCallAnswerClaims,
  relayCallSignal,
} from '@chat/application/relay-call-signal.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
} from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');
const CALL_ID = '0b9f0a56-6a0b-4a64-9a67-0a4b8f7c1e11';

const direct: Conversation = {
  id: 'convo-1',
  kind: { value: 'direct' },
  directKey: directKeyFor('an', 'binh'),
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: NOW,
  deletedAt: null,
};
const group: Conversation = { ...direct, id: 'group-1', kind: { value: 'group' }, directKey: null };

const member = (conversationId: string, userId: string, deletedAt: Date | null = null): Membership => ({
  conversationId,
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt,
});

class RecordingPoster implements ConnectionPoster {
  readonly posted: { connectionId: string; frame: SocketFrame }[] = [];
  async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
    this.posted.push({ connectionId, frame });
    return ok(undefined);
  }
}

class CountingBlocks implements BlockChecker {
  reads = 0;
  constructor(private blocked = false) {}
  async blockedBetween(): Promise<Result<boolean, AppError>> {
    this.reads += 1;
    return ok(this.blocked);
  }
}

const setUp = async (
  options: {
    blocked?: boolean;
    peerOnline?: boolean;
    peerLeft?: boolean;
    limit?: number;
    claims?: boolean;
  } = {},
) => {
  const conversations = new FakeConversationRepository([direct, group]);
  const memberships = new FakeMembershipRepository([
    member('convo-1', 'an'),
    member('convo-1', 'binh', options.peerLeft === true ? NOW : null),
    member('group-1', 'an'),
    member('group-1', 'binh'),
    member('group-1', 'chi'),
  ]);
  const connections = new FakeConnectionRepository();
  await connections.register('an', 'conn-an-1', NOW);
  if (options.peerOnline !== false) {
    await connections.register('binh', 'conn-binh-1', NOW);
    await connections.register('binh', 'conn-binh-2', NOW);
  }
  const poster = new RecordingPoster();
  const blocks = new CountingBlocks(options.blocked === true);
  const limiter = createRateLimiter({
    counter: createMemoryRateCounter(),
    clock: fixedClock(NOW),
    rules: {
      ...CHAT_RATE_DEFAULTS,
      'chat.callInvite': { limit: options.limit ?? 6, windowSec: 60 },
    },
  });
  const routes = createCallRouteCache(() => NOW.getTime());
  const answers = options.claims === true ? createMemoryCallAnswerClaims() : undefined;
  const ports = { conversations, memberships, blocks, connections, poster, limiter, routes, answers };
  const send = (signal: CallSignalDto, from = 'an', connectionId = 'conn-an-1', conversationId = 'convo-1') =>
    relayCallSignal(ports, {
      senderId: from,
      connectionId,
      frame: { type: 'call', conversationId, callId: CALL_ID, signal },
    });
  return { send, poster, blocks, ports, connections };
};

describe('relayCallSignal (FR-14.1, D-153)', () => {
  it('relays an invite to every socket the other person holds, stamped with the authenticated sender', async () => {
    const { send, poster } = await setUp();

    const result = await send({ kind: 'invite', media: 'video' });

    expect(result.ok).toBe(true);
    expect(poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-binh-1', 'conn-binh-2']);
    expect(poster.posted[0]?.frame).toEqual({
      type: 'call',
      conversationId: 'convo-1',
      callId: CALL_ID,
      fromUserId: 'an',
      signal: { kind: 'invite', media: 'video' },
    });
  });

  it('relays every ordinary signal, SDP included, unchanged', async () => {
    const { send, poster } = await setUp();
    await send({ kind: 'invite', media: 'voice' });
    poster.posted.length = 0;

    for (const signal of [
      { kind: 'offer', sdp: 'v=0 ...' },
      { kind: 'ice', candidate: { candidate: 'candidate:1 1 UDP 1 10.0.0.1 9 typ host', sdpMid: '0' } },
      { kind: 'hangup' },
    ] satisfies CallSignalDto[]) {
      await send(signal);
    }

    expect(poster.posted.filter((p) => p.connectionId === 'conn-binh-1').map((p) => p.frame)).toEqual([
      expect.objectContaining({ signal: { kind: 'offer', sdp: 'v=0 ...' } }),
      expect.objectContaining({ signal: expect.objectContaining({ kind: 'ice' }) }),
      expect.objectContaining({ signal: { kind: 'hangup' } }),
    ]);
  });

  it('refuses a group: calls are between two people', async () => {
    const { send, poster } = await setUp();
    const result = await send({ kind: 'invite', media: 'voice' }, 'an', 'conn-an-1', 'group-1');
    expect(result.ok).toBe(false);
    expect(poster.posted).toEqual([]);
  });

  it('refuses someone who is not one of the pair', async () => {
    const { send, poster } = await setUp();
    const result = await send({ kind: 'invite', media: 'voice' }, 'chi', 'conn-chi');
    expect(result.ok).toBe(false);
    expect(poster.posted).toEqual([]);
  });

  it('refuses when the other person has left the conversation', async () => {
    const { send, poster } = await setUp({ peerLeft: true });
    const result = await send({ kind: 'invite', media: 'voice' });
    expect(result.ok).toBe(false);
    expect(poster.posted).toEqual([]);
  });

  it('a blocked pair cannot ring: nobody is rung, the caller is told `unavailable: blocked`', async () => {
    const { send, poster } = await setUp({ blocked: true });

    await send({ kind: 'invite', media: 'voice' });

    expect(poster.posted).toHaveLength(1);
    expect(poster.posted[0]?.connectionId).toBe('conn-an-1');
    expect(poster.posted[0]?.frame).toMatchObject({ signal: { kind: 'unavailable', reason: 'blocked' } });
  });

  it('answers `unavailable: offline` at once when the other person has no open socket (no push in v1)', async () => {
    const { send, poster } = await setUp({ peerOnline: false });

    await send({ kind: 'invite', media: 'voice' });

    expect(poster.posted).toHaveLength(1);
    expect(poster.posted[0]?.frame).toMatchObject({ signal: { kind: 'unavailable', reason: 'offline' } });
  });

  it('drops a non-invite for an offline peer silently', async () => {
    const { send, poster } = await setUp({ peerOnline: false });
    await send({ kind: 'cancel' });
    expect(poster.posted).toEqual([]);
  });

  it('rate-limits invites per user (D-148): past the limit it is `unavailable: rate_limited`, not a ring', async () => {
    const { send, poster } = await setUp({ limit: 2 });
    await send({ kind: 'invite', media: 'voice' });
    await send({ kind: 'invite', media: 'voice' });
    poster.posted.length = 0;

    await send({ kind: 'invite', media: 'voice' });

    expect(poster.posted).toHaveLength(1);
    expect(poster.posted[0]?.frame).toMatchObject({
      signal: { kind: 'unavailable', reason: 'rate_limited' },
    });
  });

  it('the server never accepts an `unavailable` from a client', async () => {
    const { send, poster } = await setUp();
    await send({ kind: 'unavailable', reason: 'blocked' });
    expect(poster.posted).toEqual([]);
  });

  it("tells the answerer's other tabs when a call is accepted or declined — first answer wins", async () => {
    const { send, poster, connections } = await setUp();
    await connections.register('binh', 'conn-binh-3', NOW);
    await send({ kind: 'invite', media: 'voice' });
    poster.posted.length = 0;

    await send({ kind: 'accept' }, 'binh', 'conn-binh-1');

    const targets = poster.posted.map((p) => p.connectionId).sort();
    expect(targets).toEqual(['conn-an-1', 'conn-binh-2', 'conn-binh-3']);
    expect(poster.posted.every((p) => p.frame.type === 'call' && p.frame.fromUserId === 'binh')).toBe(true);
  });

  it('the server never accepts an `answered` from a client either', async () => {
    const { send, poster } = await setUp({ claims: true });
    await send({ kind: 'answered' }, 'binh', 'conn-binh-1');
    expect(poster.posted).toEqual([]);
  });

  describe('first answer wins (BUG-008)', () => {
    const ringBoth = async () => {
      const world = await setUp({ claims: true });
      await world.send({ kind: 'invite', media: 'video' });
      world.poster.posted.length = 0;
      return world;
    };
    const toConnection = (poster: { posted: { connectionId: string; frame: unknown }[] }, id: string) =>
      poster.posted.filter((p) => p.connectionId === id).map((p) => p.frame);

    it("a second accept from the callee's other device is answered `answered` and never reaches the caller", async () => {
      const { send, poster } = await ringBoth();

      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');
      poster.posted.length = 0;
      const second = await send({ kind: 'accept' }, 'binh', 'conn-binh-2');

      expect(second.ok).toBe(true);
      // Exactly one frame, to the loser alone: nothing for the caller, nothing for the winner.
      expect(poster.posted).toHaveLength(1);
      expect(poster.posted[0]?.connectionId).toBe('conn-binh-2');
      expect(poster.posted[0]?.frame).toEqual({
        type: 'call',
        conversationId: 'convo-1',
        callId: CALL_ID,
        fromUserId: 'binh',
        signal: { kind: 'answered' },
      });
    });

    it("the first accept still reaches the caller and the callee's other device", async () => {
      const { send, poster } = await ringBoth();

      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');

      expect(poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-an-1', 'conn-binh-2']);
    });

    it('a decline after an accept is dropped too: it cannot end the call the other device answered', async () => {
      const { send, poster } = await ringBoth();

      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');
      poster.posted.length = 0;
      await send({ kind: 'decline' }, 'binh', 'conn-binh-2');

      expect(toConnection(poster, 'conn-an-1')).toEqual([]);
      expect(toConnection(poster, 'conn-binh-2')).toMatchObject([{ signal: { kind: 'answered' } }]);
    });

    it('an accept after a decline loses: a declined call is answered', async () => {
      const { send, poster } = await ringBoth();

      await send({ kind: 'decline' }, 'binh', 'conn-binh-1');
      poster.posted.length = 0;
      await send({ kind: 'accept' }, 'binh', 'conn-binh-2');

      expect(toConnection(poster, 'conn-an-1')).toEqual([]);
      expect(toConnection(poster, 'conn-binh-2')).toMatchObject([{ signal: { kind: 'answered' } }]);
    });

    it('a retransmitted accept from the winner is relayed again, not refused', async () => {
      const { send, poster } = await ringBoth();

      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');
      poster.posted.length = 0;
      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');

      expect(toConnection(poster, 'conn-an-1')).toHaveLength(1);
    });

    it('does not arbitrate signals that are not answers: negotiation and hang-ups flow after the claim', async () => {
      const { send, poster } = await ringBoth();
      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');
      poster.posted.length = 0;

      await send({ kind: 'answer', sdp: 'v=0' }, 'binh', 'conn-binh-1');
      await send({ kind: 'ice', candidate: { candidate: 'c1' } }, 'binh', 'conn-binh-1');
      await send({ kind: 'hangup' }, 'binh', 'conn-binh-1');

      expect(toConnection(poster, 'conn-an-1')).toHaveLength(3);
    });

    it('a stranger is refused before any claim, so cannot take a call from its callee', async () => {
      const { send, poster } = await ringBoth();

      const result = await send({ kind: 'accept' }, 'mallory', 'conn-mallory');
      expect(result.ok).toBe(false);

      // The real callee still wins.
      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');
      expect(poster.posted.map((p) => p.connectionId)).toContain('conn-an-1');
    });

    it('without a claims port every answer is relayed, as before', async () => {
      const { send, poster } = await setUp();
      await send({ kind: 'invite', media: 'voice' });
      poster.posted.length = 0;

      await send({ kind: 'accept' }, 'binh', 'conn-binh-1');
      await send({ kind: 'accept' }, 'binh', 'conn-binh-2');

      expect(toConnection(poster, 'conn-an-1')).toHaveLength(2);
    });
  });

  it("mid-call signals reuse the invite's checks: one block read for the whole call, not one per candidate", async () => {
    const { send, blocks } = await setUp();
    await send({ kind: 'invite', media: 'voice' });
    for (let i = 0; i < 20; i += 1) await send({ kind: 'ice', candidate: { candidate: `c${i}` } });
    expect(blocks.reads).toBe(1);
  });

  it('a blocked person cannot push an offer, candidate, answer, cancel or hang-up through a cold route cache', async () => {
    const { send, poster, blocks } = await setUp({ blocked: true });

    for (const signal of [
      { kind: 'offer', sdp: 'v=0 smuggled' },
      { kind: 'answer', sdp: 'v=0 smuggled' },
      { kind: 'ice', candidate: { candidate: 'candidate:1 1 UDP 1 10.0.0.1 9 typ host' } },
      { kind: 'cancel' },
      { kind: 'hangup' },
    ] satisfies CallSignalDto[]) {
      // `binh` is the blocked side here; either direction of a block counts (D-120).
      const result = await send(signal, 'binh', 'conn-binh-1');
      expect(result.ok).toBe(true); // dropped, not an error: there is no error channel on the socket
    }

    expect(poster.posted).toEqual([]);
    expect(blocks.reads).toBe(5); // nothing was cached for a pair that is not allowed
  });

  it('a non-invite on a cold cache is checked once, relayed, and the rest of the burst rides the cache', async () => {
    const { send, poster, blocks } = await setUp();

    await send({ kind: 'offer', sdp: 'v=0' });
    for (let i = 0; i < 10; i += 1) await send({ kind: 'ice', candidate: { candidate: `c${i}` } });

    expect(blocks.reads).toBe(1);
    expect(poster.posted.filter((p) => p.connectionId === 'conn-binh-1')).toHaveLength(11);
  });

  it('fails a non-invite closed too when the environment has no block check', async () => {
    const { ports, poster } = await setUp();
    const result = await relayCallSignal(
      { ...ports, blocks: undefined },
      {
        senderId: 'an',
        connectionId: 'conn-an-1',
        frame: {
          type: 'call',
          conversationId: 'convo-1',
          callId: CALL_ID,
          signal: { kind: 'offer', sdp: 'v=0' },
        },
      },
    );
    expect(result.ok).toBe(false);
    expect(poster.posted).toEqual([]);
  });

  it('an invite always re-checks, so a new block stops the next call', async () => {
    const { send, blocks } = await setUp();
    await send({ kind: 'invite', media: 'voice' });
    await send({ kind: 'hangup' });
    await send({ kind: 'invite', media: 'voice' });
    expect(blocks.reads).toBe(2);
  });

  it('fails an invite closed when the environment has no block check', async () => {
    const { ports, poster } = await setUp();
    const result = await relayCallSignal(
      { ...ports, blocks: undefined },
      {
        senderId: 'an',
        connectionId: 'conn-an-1',
        frame: {
          type: 'call',
          conversationId: 'convo-1',
          callId: CALL_ID,
          signal: { kind: 'invite', media: 'voice' },
        },
      },
    );
    expect(result.ok).toBe(false);
    expect(poster.posted).toEqual([]);
  });
});

describe('createCallRouteCache', () => {
  it('forgets after the time-to-live', () => {
    let now = 0;
    const cache = createCallRouteCache(() => now, 1000);
    cache.set('c', 'u', 'peer');
    expect(cache.get('c', 'u')).toBe('peer');
    now = 1001;
    expect(cache.get('c', 'u')).toBeUndefined();
  });

  it('defaults to ten seconds (D-164): a block lands in a warm container that soon', () => {
    let now = 0;
    const cache = createCallRouteCache(() => now);
    cache.set('c', 'u', 'peer');
    now = CALL_ROUTE_TTL_MS - 1;
    expect(cache.get('c', 'u')).toBe('peer');
    now = CALL_ROUTE_TTL_MS;
    expect(cache.get('c', 'u')).toBeUndefined();
    expect(CALL_ROUTE_TTL_MS).toBe(10_000);
  });
});
