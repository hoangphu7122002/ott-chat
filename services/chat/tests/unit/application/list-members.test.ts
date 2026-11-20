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
    expect(result.value.members.map((m) => [m.membership.userId, m.membership.lastReadSeq])).toEqual([
      ['a', 5],
      ['b', 2],
    ]);
    // "seen by N up to seq 4" is a count over the rows, not a second table.
    expect(result.value.members.filter((m) => m.membership.lastReadSeq >= 4)).toHaveLength(1);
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

  it('leaves removed members out of the list a caller counts', async () => {
    const memberships = new FakeMembershipRepository([
      member('a', 3),
      member('gone', 9, new Date('2026-01-01')),
    ]);

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.members.map((m) => m.membership.userId)).toEqual(['a']);
  });

  it('still carries a removed member separately, so their messages keep a name', async () => {
    // T10. Leaving is a soft delete and the messages a member sent stay
    // (GLOSSARY "Member") — a thread that resolved names from the live list
    // alone would drop back to a UUID the moment somebody left.
    const memberships = new FakeMembershipRepository(
      [member('a', 3), member('gone', 9, new Date('2026-01-01'))],
      { a: 'An', gone: 'Bình' },
    );

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.formerMembers.map((m) => [m.membership.userId, m.displayName])).toEqual([
      ['gone', 'Bình'],
    ]);
  });

  it('carries the name identity has for each live member', async () => {
    const memberships = new FakeMembershipRepository([member('a', 1), member('b', 1)], {
      a: 'An',
      b: 'Bình',
    });

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.members.map((m) => m.displayName)).toEqual(['An', 'Bình']);
  });

  it('carries each member’s avatar URL, a former member’s too (D-122)', async () => {
    const memberships = new FakeMembershipRepository(
      [member('a', 1), member('b', 1), member('gone', 1, new Date('2026-01-01'))],
      { a: 'An', b: 'Bình', gone: 'Cường' },
      { a: 'https://cdn.test/a.webp', gone: 'https://cdn.test/gone.webp' },
    );

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.members.map((m) => [m.membership.userId, m.avatarUrl])).toEqual([
      ['a', 'https://cdn.test/a.webp'],
      ['b', null],
    ]);
    expect(result.value.formerMembers.map((m) => m.avatarUrl)).toEqual(['https://cdn.test/gone.webp']);
  });

  it('reports no name as null for an id identity has never heard of', async () => {
    // No foreign key to `identity.profiles` (D-104): a membership can name an
    // id with no profile row, and it must read back as a member without a name
    // rather than vanish from a list a permission check depends on.
    const memberships = new FakeMembershipRepository([member('a', 1), member('ghost', 1)], {
      a: 'An',
    });

    const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.members.map((m) => [m.membership.userId, m.displayName])).toEqual([
      ['a', 'An'],
      ['ghost', null],
    ]);
  });

  // FR-3.9, D-173: the cursor is recorded for everyone; what a caller is shown is filtered.
  describe('read receipts privacy', () => {
    const readOf = (value: Awaited<ReturnType<typeof listMembers>>, userId: string) => {
      if (!value.ok) throw new Error('refused');
      return value.value.members.find((m) => m.membership.userId === userId)?.membership;
    };

    it('withholds the read mark of a member who turned receipts off, and says so', async () => {
      const memberships = new FakeMembershipRepository([
        member('a', 5),
        member('b', 4),
        member('c', 3),
      ]).hideReceipts('b');

      const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

      expect(readOf(result, 'b')?.lastReadSeq).toBe(0);
      expect(readOf(result, 'b')?.lastDeliveredSeq).toBe(4); // delivery is never hidden
      expect(readOf(result, 'c')?.lastReadSeq).toBe(3);
      if (result.ok) expect([...(result.value.readHidden ?? [])]).toEqual(['b']);
    });

    it('is reciprocal: a caller with receipts off sees nobody else’s read marks', async () => {
      const memberships = new FakeMembershipRepository([member('a', 5), member('b', 4)]).hideReceipts('a');

      const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

      expect(readOf(result, 'a')?.lastReadSeq).toBe(5);
      expect(readOf(result, 'b')?.lastReadSeq).toBe(0);
      expect(readOf(result, 'b')?.lastDeliveredSeq).toBe(4);
      if (result.ok) expect([...(result.value.readHidden ?? [])]).toEqual(['b']);
    });

    it('never hides the caller from themselves', async () => {
      const memberships = new FakeMembershipRepository([member('a', 5)]).hideReceipts('a');

      const result = await listMembers({ memberships }, { conversationId: 'convo-1', callerId: 'a' });

      expect(readOf(result, 'a')?.lastReadSeq).toBe(5);
      if (result.ok) expect(result.value.readHidden?.size).toBe(0);
    });
  });
});
