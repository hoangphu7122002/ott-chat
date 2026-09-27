import { describe, expect, it } from 'vitest';
import { isErr } from '@ott/kernel';
import { markDelivered } from '@chat/application/mark-delivered.js';
import { FakeMembershipRepository, FakeReadStateRepository } from '@chat/tests/unit/fakes.js';

describe('markDelivered', () => {
  it("moves the caller's own delivered mark forward", async () => {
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

    const result = await markDelivered(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'member-1', seq: 5 },
    );

    expect(result.ok).toBe(true);
    expect(readState.deliveredMarks.get('convo-1:member-1')).toBe(5);
  });

  it('refuses a caller who is not a member', async () => {
    const memberships = new FakeMembershipRepository();
    const readState = new FakeReadStateRepository();

    const result = await markDelivered(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'stranger', seq: 5 },
    );

    expect(isErr(result)).toBe(true);
    expect(readState.deliveredMarks.size).toBe(0);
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

    const result = await markDelivered(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'left', seq: 5 },
    );

    expect(isErr(result)).toBe(true);
  });

  it('never moves backward when replayed out of order', async () => {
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

    await markDelivered(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'member-1', seq: 10 },
    );
    await markDelivered(
      { memberships, readState },
      { conversationId: 'convo-1', callerId: 'member-1', seq: 3 },
    );

    expect(readState.deliveredMarks.get('convo-1:member-1')).toBe(10);
  });
});
