import { describe, expect, it } from 'vitest';
import { isErr } from '@ott/kernel';
import { markRead } from '@chat/application/mark-read.js';
import { FakeMembershipRepository, FakeReadStateRepository } from '@chat/tests/unit/fakes.js';

describe('markRead', () => {
  it("moves the caller's own read mark forward", async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'member-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const readState = new FakeReadStateRepository();

    const result = await markRead(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'member-1', seq: 5 },
    );

    expect(result.ok).toBe(true);
    expect(readState.readMarks.get('convo-1:member-1')).toBe(5);
  });

  it('refuses a caller who is not a member', async () => {
    const memberships = new FakeMembershipRepository();
    const readState = new FakeReadStateRepository();

    const result = await markRead(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'stranger', seq: 5 },
    );

    expect(isErr(result)).toBe(true);
    expect(readState.readMarks.size).toBe(0);
  });

  it('refuses a removed member, not a silent no-op', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'left',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: new Date('2026-01-01T00:00:00Z'),
      },
    ]);
    const readState = new FakeReadStateRepository();

    const result = await markRead(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'left', seq: 5 },
    );

    expect(isErr(result)).toBe(true);
  });

  it('delegates the monotonic guarantee to the repository, never compares in the use case', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'member-1',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const readState = new FakeReadStateRepository();

    await markRead({ memberships, readState }, { conversationId: 'convo-1', callerId: 'member-1', seq: 10 });
    await markRead({ memberships, readState }, { conversationId: 'convo-1', callerId: 'member-1', seq: 3 });

    expect(readState.readMarks.get('convo-1:member-1')).toBe(10);
  });
});
