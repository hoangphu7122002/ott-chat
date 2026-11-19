import { describe, expect, it } from 'vitest';
import { err, fixedClock, isErr, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { markDelivered } from '@chat/application/mark-delivered.js';
import type { BlockChecker, EventPublisher } from '@chat/application/ports.js';
import type { ChatEvent } from '@chat/contract/events/chat-event.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeReadStateRepository,
} from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

class RecordingEventPublisher implements EventPublisher {
  readonly published: ChatEvent[] = [];
  async publish(event: ChatEvent): Promise<Result<void, AppError>> {
    this.published.push(event);
    return ok(undefined);
  }
}

const group: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Lớp CO5185' },
  avatarUrl: null,
  ownerId: 'member-1',
  createdAt: NOW,
  deletedAt: null,
};

const direct: Conversation = {
  id: 'convo-1',
  kind: { value: 'direct' },
  directKey: 'member-1:member-2',
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: NOW,
  deletedAt: null,
};

const member = (overrides: Partial<Membership> = {}): Membership => ({
  conversationId: 'convo-1',
  userId: 'member-1',
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
  ...overrides,
});

const build = (members: Membership[] = [member()], conversation: Conversation = group) => ({
  conversations: new FakeConversationRepository([conversation]),
  memberships: new FakeMembershipRepository(members),
  readState: new FakeReadStateRepository(),
  events: new RecordingEventPublisher(),
  clock: fixedClock(NOW),
});

const input = { conversationId: 'convo-1', callerId: 'member-1', seq: 5 };

describe('markDelivered', () => {
  it("moves the caller's own delivered mark forward", async () => {
    const ports = build();

    const result = await markDelivered(ports, input);

    expect(result.ok).toBe(true);
    expect(ports.readState.deliveredMarks.get('convo-1:member-1')).toBe(5);
  });

  it('refuses a caller who is not a member', async () => {
    const ports = build([]);

    const result = await markDelivered(ports, { ...input, callerId: 'stranger' });

    expect(isErr(result)).toBe(true);
    expect(ports.readState.deliveredMarks.size).toBe(0);
    expect(ports.events.published).toEqual([]);
  });

  it('refuses a removed member, not a silent no-op (D-163: a former member has nothing live)', async () => {
    const ports = build([member({ userId: 'left', deletedAt: NOW })]);

    const result = await markDelivered(ports, { ...input, callerId: 'left' });

    expect(isErr(result)).toBe(true);
    expect(ports.readState.deliveredMarks.size).toBe(0);
    expect(ports.events.published).toEqual([]);
  });

  it('delegates the monotonic guarantee to the repository', async () => {
    const ports = build();

    await markDelivered(ports, { ...input, seq: 10 });
    await markDelivered(ports, { ...input, seq: 3 });

    expect(ports.readState.deliveredMarks.get('convo-1:member-1')).toBe(10);
  });

  it('is rate limited per user, and stops before touching the mark', async () => {
    const ports = build();
    const limiter = { take: async () => err(unavailable('too many')) };

    const result = await markDelivered({ ...ports, limiter }, input);

    expect(isErr(result)).toBe(true);
    expect(ports.readState.deliveredMarks.size).toBe(0);
  });
});

describe('markDelivered: announcing the advance (FR-3.7, D-165)', () => {
  it('publishes DeliveredAdvanced with the new mark when it moved', async () => {
    const ports = build();

    await markDelivered(ports, input);

    expect(ports.events.published).toHaveLength(1);
    expect(ports.events.published[0]).toMatchObject({
      type: 'DeliveredAdvanced',
      conversationId: 'convo-1',
      userId: 'member-1',
      lastDeliveredSeq: 5,
      occurredAt: NOW.toISOString(),
    });
  });

  it('publishes nothing for a replay or a lower seq', async () => {
    const ports = build();
    await markDelivered(ports, { ...input, seq: 10 });
    ports.events.published.length = 0;

    await markDelivered(ports, { ...input, seq: 10 });
    await markDelivered(ports, { ...input, seq: 3 });

    expect(ports.events.published).toEqual([]);
  });

  it('works with no event bus configured (make dev)', async () => {
    const ports = { ...build(), events: undefined };

    const result = await markDelivered(ports, input);

    expect(result.ok).toBe(true);
  });

  it('a failed or throwing publish never fails the already-committed mark', async () => {
    const ports = build();
    const failing: EventPublisher = { publish: async () => err(unavailable('bus down')) };
    const throwing: EventPublisher = { publish: () => Promise.reject(new Error('adapter blew up')) };

    const first = await markDelivered({ ...ports, events: failing }, input);
    const second = await markDelivered({ ...ports, events: throwing }, { ...input, seq: 6 });

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(ports.readState.deliveredMarks.get('convo-1:member-1')).toBe(6);
  });
});

describe('markDelivered: across a block (D-159)', () => {
  const peers = [member(), member({ userId: 'member-2' })];

  it('moves the mark but announces nothing in a direct conversation between a blocked pair', async () => {
    const ports = build(peers, direct);
    const blocks: BlockChecker = { blockedBetween: async () => ok(true) };

    const result = await markDelivered({ ...ports, blocks }, input);

    expect(result.ok).toBe(true);
    expect(ports.readState.deliveredMarks.get('convo-1:member-1')).toBe(5);
    expect(ports.events.published).toEqual([]);
  });

  it('announces in a direct conversation when nobody is blocked', async () => {
    const ports = build(peers, direct);
    const blocks: BlockChecker = { blockedBetween: async () => ok(false) };

    await markDelivered({ ...ports, blocks }, input);

    expect(ports.events.published).toHaveLength(1);
  });

  it('fails closed in a direct conversation when no block check is wired', async () => {
    const ports = build(peers, direct);

    await markDelivered(ports, input);

    expect(ports.events.published).toEqual([]);
  });

  it('never consults blocks for a group', async () => {
    const ports = build();
    const blocks: BlockChecker = { blockedBetween: async () => ok(true) };

    await markDelivered({ ...ports, blocks }, input);

    expect(ports.events.published).toHaveLength(1);
  });
});
