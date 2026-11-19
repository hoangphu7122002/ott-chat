import { describe, expect, it } from 'vitest';
import type { AppError, Result } from '@ott/kernel';
import { ok } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import { relayTyping } from '@chat/application/relay-typing.js';
import type { ConnectionPoster } from '@chat/application/ports.js';
import type { Conversation } from '@chat/domain/conversation.js';
import { directKeyFor } from '@chat/domain/direct-key.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker } from '@chat/tests/unit/people-fakes.js';

const member = (userId: string, deletedAt: Date | null = null): Membership => ({
  conversationId: 'convo-1',
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt,
});

const conversation = (kind: 'direct' | 'group', directKey: string | null): Conversation => ({
  id: 'convo-1',
  kind: { value: kind },
  directKey,
  groupName: kind === 'group' ? { value: 'Lớp CO5185' } : null,
  avatarUrl: null,
  ownerId: kind === 'group' ? 'user-1' : null,
  createdAt: new Date('2026-01-01'),
  deletedAt: null,
});

/** A group conversation: typing in it is never subject to a block (D-120). */
const groupConversations = () => new FakeConversationRepository([conversation('group', null)]);

class RecordingPoster implements ConnectionPoster {
  readonly posted: { connectionId: string; frame: SocketFrame }[] = [];
  async post(connectionId: string, frame: SocketFrame): Promise<Result<void, AppError>> {
    this.posted.push({ connectionId, frame });
    return ok(undefined);
  }
}

/** A conversation with `n` members, each holding one connection. */
async function setUp(n: number) {
  const ids = Array.from({ length: n }, (_, i) => `user-${i + 1}`);
  const memberships = new FakeMembershipRepository(ids.map((id) => member(id)));
  const connections = new FakeConnectionRepository();
  for (const id of ids) await connections.register(id, `conn-${id}`, new Date('2026-01-01'));
  return { ids, memberships, connections, poster: new RecordingPoster() };
}

describe('relayTyping (FR-3.5, D-11)', () => {
  it('relays to the others, never back to the typist', async () => {
    const { memberships, connections, poster } = await setUp(3);

    const result = await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(true);
    expect(poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-user-2', 'conn-user-3']);
  });

  it('the frame carries the typist from the connection, not from the client', async () => {
    const { memberships, connections, poster } = await setUp(2);

    await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(poster.posted[0]?.frame).toEqual({
      type: 'typing',
      conversationId: 'convo-1',
      userId: 'user-1',
    });
  });

  it('D-11: at most one every 3 seconds — the second is dropped, not an error', async () => {
    const { memberships, connections, poster } = await setUp(2);
    const call = () =>
      relayTyping(
        { memberships, connections, poster, conversations: groupConversations() },
        { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
      );

    const first = await call();
    const second = await call();

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true); // a rate limit working is not a failure
    expect(poster.posted).toHaveLength(1);
    // The limit was *reached*, not skipped — the second call did ask.
    expect(connections.typingAttempts).toHaveLength(2);
  });

  it('D-11: silent in groups of ten or more', async () => {
    const { memberships, connections, poster } = await setUp(10);

    const result = await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it('nine is still a group that shows it — the cap is ten, not nine', async () => {
    const { memberships, connections, poster } = await setUp(9);

    await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(poster.posted).toHaveLength(8);
  });

  it('refuses a caller who is not a member', async () => {
    const { memberships, connections, poster } = await setUp(2);

    const result = await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'outsider', connectionId: 'conn-outsider' },
    );

    expect(result.ok).toBe(false);
    expect(poster.posted).toHaveLength(0);
  });

  it('refuses a member who was removed, and takes no rate-limit slot doing it', async () => {
    const memberships = new FakeMembershipRepository([
      member('user-1', new Date('2026-01-02')),
      member('user-2'),
    ]);
    const connections = new FakeConnectionRepository();
    await connections.register('user-1', 'conn-user-1', new Date('2026-01-01'));
    const poster = new RecordingPoster();

    const result = await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(false);
    // Membership is checked before the rate limit — the cheapest refusal first.
    expect(connections.typingAttempts).toHaveLength(0);
  });

  it('a member with no open socket is simply not posted to', async () => {
    const memberships = new FakeMembershipRepository([member('user-1'), member('absent')]);
    const connections = new FakeConnectionRepository();
    await connections.register('user-1', 'conn-user-1', new Date('2026-01-01'));
    const poster = new RecordingPoster();

    const result = await relayTyping(
      { memberships, connections, poster, conversations: groupConversations() },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });
});

// BUG-012, D-120 — a block cuts typing, both ways, in a direct conversation only.
describe('relayTyping across a block (BUG-012)', () => {
  const direct = () =>
    new FakeConversationRepository([conversation('direct', directKeyFor('user-1', 'user-2'))]);

  const type = async (typistId: 'user-1' | 'user-2', blocks: FakeBlockChecker | undefined) => {
    const { memberships, connections, poster } = await setUp(2);
    const result = await relayTyping(
      { memberships, connections, poster, conversations: direct(), blocks },
      { conversationId: 'convo-1', typistId, connectionId: `conn-${typistId}` },
    );
    return { result, poster };
  };

  it('relays in a direct conversation when nobody is blocked', async () => {
    const { result, poster } = await type('user-1', new FakeBlockChecker());
    expect(result.ok).toBe(true);
    expect(poster.posted.map((p) => p.connectionId)).toEqual(['conn-user-2']);
  });

  it('the blocker typing reaches nobody', async () => {
    const { result, poster } = await type('user-1', new FakeBlockChecker().block('user-1', 'user-2'));
    expect(result.ok).toBe(true); // silent: typing has no error channel
    expect(poster.posted).toHaveLength(0);
  });

  it('the blocked person typing reaches nobody — and is not told why', async () => {
    const { result, poster } = await type('user-2', new FakeBlockChecker().block('user-1', 'user-2'));
    expect(result.ok).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it('fails closed with no block check configured', async () => {
    const { result, poster } = await type('user-1', undefined);
    expect(result.ok).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it('a group of two is not a direct conversation: a block between two members does not reach it', async () => {
    const { memberships, connections, poster } = await setUp(2);
    await relayTyping(
      {
        memberships,
        connections,
        poster,
        conversations: groupConversations(),
        blocks: new FakeBlockChecker().block('user-1', 'user-2'),
      },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );
    expect(poster.posted).toHaveLength(1);
  });
});
