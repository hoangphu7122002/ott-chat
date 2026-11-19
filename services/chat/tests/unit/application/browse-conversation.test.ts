import { describe, expect, it } from 'vitest';
import { ok } from '@ott/kernel';
import { listMedia, MAX_BROWSE_LIMIT, searchMessages } from '@chat/application/browse-conversation.js';
import type { ConversationBrowser } from '@chat/application/ports.js';
import type { Membership } from '@chat/domain/membership.js';
import type { Message } from '@chat/domain/message.js';
import { FakeMembershipRepository } from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const message = (seq: number): Message => ({
  id: `msg-${seq}`,
  conversationId: 'convo-1',
  senderId: 'someone',
  kind: { value: 'image' },
  body: '',
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: NOW,
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
});

const member = (userId: string, overrides: Partial<Membership> = {}): Membership => ({
  conversationId: 'convo-1',
  userId,
  role: { value: 'member' },
  joinedAtSeq: 0,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
  ...overrides,
});

/** Records what it was asked; answers `seqs` (newest first) under the floor and cursor, like the real store. */
const recordingBrowser = (seqs: number[]) => {
  const calls: Array<{ op: string; joinedAtSeq: number; limit: number; terms?: readonly string[] }> = [];
  const page = (
    beforeSeq: number | null,
    joinedAtSeq: number,
    limit: number,
    ceilingSeq: number | null = null,
  ) =>
    seqs
      .filter((seq) => seq > joinedAtSeq && (beforeSeq === null || seq < beforeSeq))
      .filter((seq) => ceilingSeq === null || seq <= ceilingSeq)
      .slice(0, limit)
      .map(message);
  const browse: ConversationBrowser = {
    mediaBefore: async (_c, _k, beforeSeq, joinedAtSeq, limit, ceilingSeq) => {
      calls.push({ op: 'media', joinedAtSeq, limit });
      return ok(page(beforeSeq, joinedAtSeq, limit, ceilingSeq));
    },
    searchBefore: async (_c, terms, beforeSeq, joinedAtSeq, limit, ceilingSeq) => {
      calls.push({ op: 'search', joinedAtSeq, limit, terms });
      return ok(page(beforeSeq, joinedAtSeq, limit, ceilingSeq));
    },
  };
  return { browse, calls };
};

const cursor = { conversationId: 'convo-1', callerId: 'me', beforeSeq: null, limit: 2 };

describe('listMedia / searchMessages (D-123)', () => {
  it('reads under the caller’s own joinedAtSeq floor (FR-4.3)', async () => {
    const { browse, calls } = recordingBrowser([9, 8, 7]);
    const memberships = new FakeMembershipRepository([member('me', { joinedAtSeq: 7 })]);

    const media = await listMedia({ memberships, browse }, { ...cursor, kind: 'image', limit: 50 });
    const found = await searchMessages({ memberships, browse }, { ...cursor, query: 'tran', limit: 50 });

    expect(media.ok && media.value.items.map((m) => m.seq)).toEqual([9, 8]);
    expect(found.ok && found.value.items.map((m) => m.seq)).toEqual([9, 8]);
    expect(calls.map((c) => c.joinedAtSeq)).toEqual([7, 7]);
  });

  it('D-163 — a former member browses up to the seq they left at, and no further', async () => {
    const { browse } = recordingBrowser([9, 8, 7, 6]);
    const memberships = new FakeMembershipRepository([
      member('gone', { deletedAt: NOW, leftAtSeq: 8, joinedAtSeq: 6 }),
    ]);

    const media = await listMedia({ memberships, browse }, { ...cursor, callerId: 'gone', kind: 'image' });
    const found = await searchMessages({ memberships, browse }, { ...cursor, callerId: 'gone', query: 'x' });

    expect(media.ok && media.value.items.map((m) => m.seq)).toEqual([8, 7]);
    expect(found.ok && found.value.items.map((m) => m.seq)).toEqual([8, 7]);
  });

  it('refuses a non-member and a removed member, on both reads', async () => {
    const { browse, calls } = recordingBrowser([1]);
    const memberships = new FakeMembershipRepository([member('gone', { deletedAt: NOW })]);

    for (const callerId of ['stranger', 'gone']) {
      const media = await listMedia({ memberships, browse }, { ...cursor, callerId, kind: 'image' });
      const found = await searchMessages({ memberships, browse }, { ...cursor, callerId, query: 'x' });
      expect(!media.ok && media.error.code).toBe('FORBIDDEN');
      expect(!found.ok && found.error.code).toBe('FORBIDDEN');
    }
    expect(calls).toEqual([]);
  });

  it('gives a cursor only when an older page exists — one row past the page is read', async () => {
    const { browse, calls } = recordingBrowser([5, 4, 3]);
    const memberships = new FakeMembershipRepository([member('me')]);

    const first = await listMedia({ memberships, browse }, { ...cursor, kind: 'image' });
    expect(first.ok && first.value).toMatchObject({ nextBeforeSeq: 4 });
    expect(calls[0]?.limit).toBe(3);

    const second = await listMedia({ memberships, browse }, { ...cursor, kind: 'image', beforeSeq: 4 });
    expect(second.ok && second.value.items.map((m) => m.seq)).toEqual([3]);
    expect(second.ok && second.value.nextBeforeSeq).toBeNull();
  });

  it('caps the page size', async () => {
    const { browse, calls } = recordingBrowser([]);
    const memberships = new FakeMembershipRepository([member('me')]);

    await listMedia({ memberships, browse }, { ...cursor, kind: 'image', limit: 10_000 });
    expect(calls[0]?.limit).toBe(MAX_BROWSE_LIMIT + 1);
  });

  it('refuses a non-positive limit, an unknown kind and a blank or over-long query', async () => {
    const { browse } = recordingBrowser([]);
    const memberships = new FakeMembershipRepository([member('me')]);

    const results = [
      await listMedia({ memberships, browse }, { ...cursor, kind: 'image', limit: 0 }),
      await listMedia({ memberships, browse }, { ...cursor, kind: 'text' }),
      await searchMessages({ memberships, browse }, { ...cursor, query: '   ' }),
      await searchMessages({ memberships, browse }, { ...cursor, query: 'a'.repeat(101) }),
    ];
    expect(results.map((r) => !r.ok && r.error.code)).toEqual(['INVALID', 'INVALID', 'INVALID', 'INVALID']);
  });

  it('passes the query’s terms to the store, and a query with none reads nothing', async () => {
    const { browse, calls } = recordingBrowser([1]);
    const memberships = new FakeMembershipRepository([member('me')]);

    await searchMessages({ memberships, browse }, { ...cursor, query: ' Trần  văn ' });
    const empty = await searchMessages({ memberships, browse }, { ...cursor, query: '!!!' });

    expect(calls.map((c) => c.terms)).toEqual([['Trần', 'văn']]);
    expect(empty.ok && empty.value).toEqual({ items: [], nextBeforeSeq: null });
  });
});
