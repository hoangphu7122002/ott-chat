import { describe, expect, it } from 'vitest';
import { err, fixedClock, isErr, ok, unavailable, type AppError, type Result } from '@ott/kernel';
import { markRead } from '@chat/application/mark-read.js';
import type { EventPublisher } from '@chat/application/ports.js';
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

const NOW0 = NOW;
/** A group: the block check does not reach it, so these tests keep proving what they proved before BUG-012. */
const groupConversation: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Lớp CO5185' },
  avatarUrl: null,
  ownerId: 'member-1',
  createdAt: NOW0,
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

const build = (members: Membership[] = [member()]) => ({
  conversations: new FakeConversationRepository([groupConversation]),
  memberships: new FakeMembershipRepository(members),
  readState: new FakeReadStateRepository(),
  events: new RecordingEventPublisher(),
  clock: fixedClock(NOW),
});

describe('markRead', () => {
  it("moves the caller's own read mark forward", async () => {
    const ports = build();

    const result = await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 5 });

    expect(result.ok).toBe(true);
    expect(ports.readState.readMarks.get('convo-1:member-1')).toBe(5);
  });

  it('refuses a caller who is not a member', async () => {
    const ports = build([]);

    const result = await markRead(ports, { conversationId: 'convo-1', callerId: 'stranger', seq: 5 });

    expect(isErr(result)).toBe(true);
    expect(ports.readState.readMarks.size).toBe(0);
    expect(ports.events.published).toEqual([]);
  });

  it('refuses a removed member, not a silent no-op', async () => {
    const ports = build([member({ userId: 'left', deletedAt: NOW })]);

    const result = await markRead(ports, { conversationId: 'convo-1', callerId: 'left', seq: 5 });

    expect(isErr(result)).toBe(true);
    expect(ports.events.published).toEqual([]);
  });

  it('delegates the monotonic guarantee to the repository, never compares in the use case', async () => {
    const ports = build();

    await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 10 });
    await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 3 });

    expect(ports.readState.readMarks.get('convo-1:member-1')).toBe(10);
  });
});

describe('markRead: announcing the advance (FR-3.7)', () => {
  it('publishes ReadAdvanced with the new mark when the position moved', async () => {
    const ports = build();

    await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 5 });

    expect(ports.events.published).toHaveLength(1);
    expect(ports.events.published[0]).toMatchObject({
      type: 'ReadAdvanced',
      conversationId: 'convo-1',
      readerId: 'member-1',
      lastReadSeq: 5,
      occurredAt: NOW.toISOString(),
    });
  });

  it('publishes nothing for a replay or a lower seq', async () => {
    const ports = build();
    await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 10 });
    ports.events.published.length = 0;

    await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 10 });
    await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 3 });

    expect(ports.events.published).toEqual([]);
  });

  it('works with no event bus configured (make dev)', async () => {
    const ports = { ...build(), events: undefined };

    const result = await markRead(ports, { conversationId: 'convo-1', callerId: 'member-1', seq: 5 });

    expect(result.ok).toBe(true);
  });

  it('a failed publish never fails the already-committed mark', async () => {
    const ports = build();
    const failing: EventPublisher = { publish: async () => err(unavailable('bus down')) };
    const throwing: EventPublisher = {
      publish: () => Promise.reject(new Error('adapter blew up')),
    };

    const first = await markRead(
      { ...ports, events: failing },
      {
        conversationId: 'convo-1',
        callerId: 'member-1',
        seq: 5,
      },
    );
    const second = await markRead(
      { ...ports, events: throwing },
      {
        conversationId: 'convo-1',
        callerId: 'member-1',
        seq: 6,
      },
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(ports.readState.readMarks.get('convo-1:member-1')).toBe(6);
  });
});
