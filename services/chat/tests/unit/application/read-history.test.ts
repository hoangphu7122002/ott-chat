import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { readHistory } from '@chat/application/read-history.js';
import { FakeMembershipRepository, FakeMessageRepository } from '@chat/tests/unit/fakes.js';
import type { Message } from '@chat/domain/message.js';

const NOW = new Date('2026-01-01T00:00:00Z');

const message = (seq: number): Message => ({
  id: `msg-${seq}`,
  conversationId: 'convo-1',
  senderId: 'owner-1',
  kind: { value: 'text' },
  body: `message ${seq}`,
  clientMsgId: `client-${seq}`,
  seq,
  createdAt: NOW,
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
});

describe('readHistory', () => {
  it('a member reads history only from their joinedAtSeq onward', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'late-joiner',
        role: { value: 'member' },
        joinedAtSeq: 3,
        deletedAt: null,
      },
    ]);
    const messages = new FakeMessageRepository([message(1), message(2), message(3), message(4)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'late-joiner', beforeSeq: null, limit: 50 },
    );

    expect(result.ok && result.value.map((m) => m.seq)).toEqual([4, 3]);
  });

  it('a removed member is refused, not shown a truncated history', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'removed',
        role: { value: 'member' },
        joinedAtSeq: 1,
        deletedAt: NOW,
      },
    ]);
    const messages = new FakeMessageRepository([message(1)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'removed', beforeSeq: null, limit: 50 },
    );

    expect(isErr(result)).toBe(true);
  });

  it('refuses a non-member entirely', async () => {
    const memberships = new FakeMembershipRepository();
    const messages = new FakeMessageRepository([message(1)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'stranger', beforeSeq: null, limit: 50 },
    );

    expect(isErr(result)).toBe(true);
  });

  it('pages backwards from a cursor, never an offset', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'member-1',
        role: { value: 'member' },
        joinedAtSeq: 1,
        deletedAt: null,
      },
    ]);
    const messages = new FakeMessageRepository([message(1), message(2), message(3)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'member-1', beforeSeq: 3, limit: 50 },
    );

    expect(result.ok && result.value.map((m) => m.seq)).toEqual([2, 1]);
    expect(isOk(result)).toBe(true);
  });
});
