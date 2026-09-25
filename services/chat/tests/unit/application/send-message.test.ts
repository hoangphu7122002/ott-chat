import { describe, expect, it } from 'vitest';
import { fixedClock, isErr, isOk, ok, type AppError, type Result } from '@ott/kernel';
import { sendMessage } from '@chat/application/send-message.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
} from '@chat/tests/unit/fakes.js';
import type { ConnectionPoster, ConnectionRepository } from '@chat/application/ports.js';
import type { Connection } from '@chat/domain/connection.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

const NOW = new Date('2026-01-01T00:00:00Z');

/**
 * Local, hand-written fakes — out of this ticket's file scope is
 * `tests/unit/fakes.ts`, so these live only here (see `announce-message.test.ts`
 * for the fuller set that exercises `announceMessage` itself).
 */
class FakeConnectionRepository implements ConnectionRepository {
  constructor(private readonly connections: Connection[] = []) {}
  async register(userId: string, connectionId: string, now: Date): Promise<Result<void, AppError>> {
    this.connections.push({ userId, connectionId, connectedAt: now });
    return ok(undefined);
  }
  async forget(): Promise<Result<void, AppError>> {
    return ok(undefined);
  }
  async listForUsers(userIds: readonly string[]): Promise<Result<Connection[], AppError>> {
    return ok(this.connections.filter((c) => userIds.includes(c.userId)));
  }
}

/** `listForUsers` always throws — the lookup itself is broken, not just a post. */
class RejectingConnectionRepository implements ConnectionRepository {
  async register(): Promise<Result<void, AppError>> {
    return ok(undefined);
  }
  async forget(): Promise<Result<void, AppError>> {
    return ok(undefined);
  }
  async listForUsers(): Promise<Result<Connection[], AppError>> {
    throw new Error('connection lookup rejected');
  }
}

/** Always throws — for proving `sendMessage` survives a broken poster. */
class ThrowingConnectionPoster implements ConnectionPoster {
  async post(): Promise<Result<void, AppError>> {
    throw new Error('poster threw');
  }
}

class NoopConnectionPoster implements ConnectionPoster {
  async post(): Promise<Result<void, AppError>> {
    return ok(undefined);
  }
}

const group: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt: null,
};

const memberMembership: Membership = {
  conversationId: 'convo-1',
  userId: 'member-1',
  role: { value: 'member' },
  joinedAtSeq: 1,
  deletedAt: null,
};

const buildPorts = () => ({
  conversations: new FakeConversationRepository([group]),
  memberships: new FakeMembershipRepository([memberMembership]),
  messages: new FakeMessageRepository(),
  clock: fixedClock(NOW),
});

const send = (ports: ReturnType<typeof buildPorts>, clientMsgId: string, senderId = 'member-1') =>
  sendMessage(ports, { conversationId: 'convo-1', senderId, kind: 'text', body: 'hi', clientMsgId });

describe('sendMessage', () => {
  it('lets a member send a message', async () => {
    const ports = buildPorts();
    const result = await send(ports, 'client-msg-1');
    expect(isOk(result)).toBe(true);
    expect(result.ok && result.value.seq).toBe(1);
  });

  it('refuses someone who is not a member', async () => {
    const ports = buildPorts();
    const result = await send(ports, 'client-msg-1', 'stranger');
    expect(isErr(result)).toBe(true);
  });

  it('a resend with the same clientMsgId returns the original, not a duplicate', async () => {
    const ports = buildPorts();
    const first = await send(ports, 'client-msg-1');
    const second = await send(ports, 'client-msg-1');

    if (!first.ok || !second.ok) throw new Error('expected ok');
    expect(second.value.id).toBe(first.value.id);
    expect(second.value.seq).toBe(first.value.seq);
  });

  it('rejects an invalid message kind', async () => {
    const ports = buildPorts();
    const result = await sendMessage(ports, {
      conversationId: 'convo-1',
      senderId: 'member-1',
      kind: 'sticker',
      body: 'hi',
      clientMsgId: 'client-msg-1',
    });
    expect(isErr(result)).toBe(true);
  });
});

describe('sendMessage — announcing (T3, wired into the send path)', () => {
  /**
   * The rule that matters most: a socket dying must not turn a committed
   * message into a failed send. `ThrowingConnectionPoster` stands in for a
   * poster that is broken outright — not merely returning a failed
   * `Result` (that path is `announceMessage`'s own contract, proven in
   * `announce-message.test.ts`) — and `sendMessage`'s own `Result` must
   * still come from the write, unaffected either way.
   */
  it('still returns ok, and the message is in the store, when the poster throws', async () => {
    const ports = {
      ...buildPorts(),
      connections: new FakeConnectionRepository([
        { userId: 'member-1', connectionId: 'conn-1', connectedAt: NOW },
      ]),
      poster: new ThrowingConnectionPoster(),
    };

    const result = await send(ports, 'client-msg-1');

    expect(isOk(result)).toBe(true);
    const stored = await ports.messages.historyBefore('convo-1', null, 1, 10);
    expect(stored.ok && stored.value.map((m) => m.clientMsgId)).toContain('client-msg-1');
  });

  it('sends normally when connections/poster are wired and the poster succeeds', async () => {
    const ports = {
      ...buildPorts(),
      connections: new FakeConnectionRepository([
        { userId: 'member-1', connectionId: 'conn-1', connectedAt: NOW },
      ]),
      poster: new NoopConnectionPoster(),
    };

    const result = await send(ports, 'client-msg-1');

    expect(isOk(result)).toBe(true);
  });

  it('sends normally when connections/poster are absent — no realtime deployed yet is not a send failure', async () => {
    const result = await send(buildPorts(), 'client-msg-1');
    expect(isOk(result)).toBe(true);
  });

  /**
   * Distinct from the poster-throws test above: this is a rejection from
   * `announceMessage`'s own lookups (`connections.listForUsers`), which
   * `announceMessage` does not catch itself (see `announce-message.test.ts`
   * — that failure is meant to surface as `announceMessage`'s `Result`).
   * The outer `.catch` in `sendMessage` exists precisely for this case.
   */
  it('still returns ok when the connection lookup itself rejects, not just a post', async () => {
    const ports = {
      ...buildPorts(),
      connections: new RejectingConnectionRepository(),
      poster: new NoopConnectionPoster(),
    };

    const result = await send(ports, 'client-msg-1');

    expect(isOk(result)).toBe(true);
  });
});
