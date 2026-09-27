import { describe, expect, it } from 'vitest';
import type { AppError, Result } from '@ott/kernel';
import { ok } from '@ott/kernel';
import type { SocketFrame } from '@chat/contract/api/socket.js';
import { relayTyping } from '@chat/application/relay-typing.js';
import type { ConnectionPoster } from '@chat/application/ports.js';
import type { Membership } from '@chat/domain/membership.js';
import { FakeConnectionRepository, FakeMembershipRepository } from '@chat/tests/unit/fakes.js';

const member = (userId: string, deletedAt: Date | null = null): Membership => ({
  conversationId: 'convo-1',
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
      { memberships, connections, poster },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(true);
    expect(poster.posted.map((p) => p.connectionId).sort()).toEqual(['conn-user-2', 'conn-user-3']);
  });

  it('the frame carries the typist from the connection, not from the client', async () => {
    const { memberships, connections, poster } = await setUp(2);

    await relayTyping(
      { memberships, connections, poster },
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
        { memberships, connections, poster },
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
      { memberships, connections, poster },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });

  it('nine is still a group that shows it — the cap is ten, not nine', async () => {
    const { memberships, connections, poster } = await setUp(9);

    await relayTyping(
      { memberships, connections, poster },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(poster.posted).toHaveLength(8);
  });

  it('refuses a caller who is not a member', async () => {
    const { memberships, connections, poster } = await setUp(2);

    const result = await relayTyping(
      { memberships, connections, poster },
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
      { memberships, connections, poster },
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
      { memberships, connections, poster },
      { conversationId: 'convo-1', typistId: 'user-1', connectionId: 'conn-user-1' },
    );

    expect(result.ok).toBe(true);
    expect(poster.posted).toHaveLength(0);
  });
});
