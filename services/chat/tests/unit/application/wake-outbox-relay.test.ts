import { describe, expect, it } from 'vitest';
import { fixedClock, isOk } from '@ott/kernel';
import { addMember } from '@chat/application/add-member.js';
import { changeGroupAvatar } from '@chat/application/change-group-avatar.js';
import { createGroup } from '@chat/application/create-group.js';
import type { GroupChangePorts } from '@chat/application/commit-group-change.js';
import { openDirectConversation } from '@chat/application/open-direct-conversation.js';
import type { OutboxRelayTrigger, TransactionRunner } from '@chat/application/ports.js';
import { renameGroup } from '@chat/application/rename-group.js';
import { transferOwnership } from '@chat/application/transfer-ownership.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  groupChangePorts,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';

/**
 * D-145 — a use case that wrote a `conversations` row (and so queued a
 * `ConversationChanged` in the outbox) wakes the relay once, after the commit;
 * one that wrote nothing there, or rolled back, does not; and a wake that
 * throws never reaches the caller's `Result`.
 */
const NOW = new Date('2026-01-01T00:00:00Z');

class RecordingRelay implements OutboxRelayTrigger {
  wakes = 0;
  /** What the transaction runner had committed at the moment of each wake. */
  committedAtWake: number[] = [];
  constructor(private readonly transaction?: { committed: number }) {}
  async wake(): Promise<void> {
    this.wakes += 1;
    this.committedAtWake.push(this.transaction?.committed ?? -1);
  }
}

const throwingRelay: OutboxRelayTrigger = {
  wake: () => Promise.reject(new Error('lambda unreachable')),
};

const group: Conversation = {
  id: 'convo-1',
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: 'Book club' },
  avatarUrl: null,
  ownerId: 'owner-1',
  createdAt: NOW,
  deletedAt: null,
};

const member = (userId: string, role: 'owner' | 'member'): Membership => ({
  conversationId: 'convo-1',
  userId,
  role: { value: role },
  joinedAtSeq: 1,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

const buildPorts = () =>
  groupChangePorts(
    {
      conversations: new FakeConversationRepository([group]),
      memberships: new FakeMembershipRepository([member('owner-1', 'owner'), member('member-1', 'member')]),
    },
    NOW,
  );

describe('wake the outbox relay after a conversation change (D-145)', () => {
  it('createGroup wakes it once, after the transaction has committed', async () => {
    const base = groupChangePorts({}, NOW);
    const relay = new RecordingRelay(base.transaction);

    const result = await createGroup(
      { ...base, outboxRelay: relay },
      { ownerId: 'owner-1', name: 'Book club' },
    );

    expect(isOk(result)).toBe(true);
    expect(relay.wakes).toBe(1);
    expect(relay.committedAtWake).toEqual([1]);
  });

  it.each([
    [
      'renameGroup',
      (p: GroupChangePorts) =>
        renameGroup(p, { conversationId: 'convo-1', callerId: 'owner-1', name: 'Film club' }),
    ],
    [
      'changeGroupAvatar',
      (p: GroupChangePorts) =>
        changeGroupAvatar(p, { conversationId: 'convo-1', callerId: 'owner-1', avatarUrl: null }),
    ],
    [
      'transferOwnership',
      (p: GroupChangePorts) =>
        transferOwnership(p, { conversationId: 'convo-1', callerId: 'owner-1', newOwnerId: 'member-1' }),
    ],
  ])('%s wakes it once', async (_name, run) => {
    const base = buildPorts();
    const relay = new RecordingRelay(base.transaction);

    const result = await run({ ...base, outboxRelay: relay });

    expect(isOk(result)).toBe(true);
    expect(relay.wakes).toBe(1);
    expect(relay.committedAtWake).toEqual([1]);
  });

  it('openDirectConversation wakes it when it creates the conversation, not when it finds one', async () => {
    const relay = new RecordingRelay();
    const ports = {
      conversations: new FakeConversationRepository(),
      memberships: new FakeMembershipRepository(),
      blocks: new FakeBlockChecker(),
      friends: new FakeFriendshipChecker().befriend('an', 'binh'),
      outboxRelay: relay,
      clock: fixedClock(NOW),
    };

    await openDirectConversation(ports, { callerId: 'an', otherUserId: 'binh' });
    expect(relay.wakes).toBe(1);

    await openDirectConversation(ports, { callerId: 'binh', otherUserId: 'an' });
    expect(relay.wakes).toBe(1);
  });

  it('does not wake it for a membership-only change (no conversations row is written)', async () => {
    const base = buildPorts();
    const relay = new RecordingRelay(base.transaction);

    const result = await addMember(
      { ...base, outboxRelay: relay },
      { conversationId: 'convo-1', callerId: 'owner-1', targetUserId: 'member-2' },
    );

    expect(isOk(result)).toBe(true);
    expect(relay.wakes).toBe(0);
  });

  it('does not wake it when the change is refused and rolled back', async () => {
    const base = buildPorts();
    const relay = new RecordingRelay(base.transaction);

    const result = await renameGroup(
      { ...base, outboxRelay: relay },
      { conversationId: 'convo-1', callerId: 'member-1', name: 'Film club' },
    );

    expect(result.ok).toBe(false);
    expect(base.transaction.rolledBack).toBe(1);
    expect(relay.wakes).toBe(0);
  });

  it('does not wake it when the transaction itself fails', async () => {
    const base = buildPorts();
    const relay = new RecordingRelay();
    const failing: TransactionRunner = {
      run: async () => ({ ok: false, error: { code: 'INTERNAL', message: 'commit failed' } }),
    } as TransactionRunner;

    const result = await renameGroup(
      { ...base, transaction: failing, outboxRelay: relay },
      { conversationId: 'convo-1', callerId: 'owner-1', name: 'Film club' },
    );

    expect(result.ok).toBe(false);
    expect(relay.wakes).toBe(0);
  });

  it('a wake that throws does not fail the use case', async () => {
    const base = buildPorts();
    const renamed = await renameGroup(
      { ...base, outboxRelay: throwingRelay },
      { conversationId: 'convo-1', callerId: 'owner-1', name: 'Film club' },
    );
    expect(isOk(renamed)).toBe(true);

    const opened = await openDirectConversation(
      {
        conversations: new FakeConversationRepository(),
        memberships: new FakeMembershipRepository(),
        blocks: new FakeBlockChecker(),
        friends: new FakeFriendshipChecker().befriend('an', 'binh'),
        outboxRelay: throwingRelay,
        clock: fixedClock(NOW),
      },
      { callerId: 'an', otherUserId: 'binh' },
    );
    expect(isOk(opened)).toBe(true);
  });

  it('works unchanged where there is no relay to wake (local dev, tests)', async () => {
    const result = await createGroup(groupChangePorts({}, NOW), { ownerId: 'owner-1', name: 'Book club' });
    expect(isOk(result)).toBe(true);
  });
});
