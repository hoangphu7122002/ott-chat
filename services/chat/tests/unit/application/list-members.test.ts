import { describe, expect, it } from 'vitest';
import { listMembers } from '@chat/application/list-members.js';
import type { Membership } from '@chat/domain/membership.js';
import { FakeMembershipRepository } from '@chat/tests/unit/fakes.js';

const member = (userId: string, lastReadSeq: number, deletedAt: Date | null = null): Membership => ({
  conversationId: 'convo-1',
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq,
  lastDeliveredSeq: lastReadSeq,
  deletedAt,
});

describe('listMembers', () => {
  it('carries each member’s read mark — this is what "seen by N" counts', async () => {
    const memberships = new FakeMembershipRepository([member('a', 5), member('b', 2)]);

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((m) => [m.userId, m.lastReadSeq])).toEqual([
      ['a', 5],
      ['b', 2],
    ]);
    // "seen by N up to seq 4" is a count over the rows, not a second table.
    expect(result.value.filter((m) => m.lastReadSeq >= 4)).toHaveLength(1);
  });

  it('refuses a caller who is not a member — who is here is not public', async () => {
    const memberships = new FakeMembershipRepository([member('a', 1)]);

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'x' });

    expect(result.ok).toBe(false);
  });

  it('refuses a caller whose membership was soft-deleted, immediately', async () => {
    const memberships = new FakeMembershipRepository([member('a', 1, new Date('2026-01-01'))]);

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(false);
  });

  it('leaves removed members out of the list a caller sees', async () => {
    const memberships = new FakeMembershipRepository([
      member('a', 3),
      member('gone', 9, new Date('2026-01-01')),
    ]);

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((m) => m.userId)).toEqual(['a']);
  });
});
