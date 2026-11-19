import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { readHistory } from '@chat/application/read-history.js';
import {
  FakeMembershipRepository,
  FakeMessageRepository,
  FakeReactionRepository,
} from '@chat/tests/unit/fakes.js';
import type { ReactionRepository } from '@chat/application/ports.js';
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
  it('a member reads history strictly above their joinedAtSeq, never at it (#56)', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'late-joiner',
        role: { value: 'member' },
        joinedAtSeq: 2,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const messages = new FakeMessageRepository([message(1), message(2), message(3), message(4)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'late-joiner', beforeSeq: null, limit: 50 },
    );

    expect(result.ok && result.value.messages.map((m) => m.seq)).toEqual([4, 3]);
  });

  it('a removed member is refused, not shown a truncated history', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'removed',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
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

  it('D-163 — a former member reads up to the seq they left at, and no further', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'former',
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: NOW,
        leftAtSeq: 3,
      },
    ]);
    const messages = new FakeMessageRepository([1, 2, 3, 4, 5].map(message));

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'former', beforeSeq: null, limit: 50 },
    );

    expect(result.ok && result.value.messages.map((m) => m.seq)).toEqual([3, 2]);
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
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const messages = new FakeMessageRepository([message(1), message(2), message(3)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'member-1', beforeSeq: 3, limit: 50 },
    );

    expect(result.ok && result.value.messages.map((m) => m.seq)).toEqual([2, 1]);
    expect(isOk(result)).toBe(true);
  });

  it('two different callers reading the same page see their own `mine` (T1b)', async () => {
    const memberships = new FakeMembershipRepository([
      {
        conversationId: 'convo-1',
        userId: 'user-a',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
      {
        conversationId: 'convo-1',
        userId: 'user-b',
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 0,
        lastDeliveredSeq: 0,
        deletedAt: null,
      },
    ]);
    const messages = new FakeMessageRepository([message(1)]);
    const reactions = new FakeReactionRepository();
    await reactions.set('msg-1', 'user-a', 'like', NOW);

    const asA = await readHistory(
      { memberships, messages, reactions },
      { conversationId: 'convo-1', callerId: 'user-a', beforeSeq: null, limit: 50 },
    );
    const asB = await readHistory(
      { memberships, messages, reactions },
      { conversationId: 'convo-1', callerId: 'user-b', beforeSeq: null, limit: 50 },
    );

    expect(asA.ok && asA.value.reactions.get('msg-1')).toEqual([{ code: 'like', count: 1, mine: true }]);
    expect(asB.ok && asB.value.reactions.get('msg-1')).toEqual([{ code: 'like', count: 1, mine: false }]);
  });

  it('a page of many messages calls `summarise` exactly once (T1b — no N+1)', async () => {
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
    const messages = new FakeMessageRepository([message(1), message(2), message(3)]);
    const inner = new FakeReactionRepository();
    let summariseCalls = 0;
    const countingReactions: ReactionRepository = {
      set: (...args) => inner.set(...args),
      remove: (...args) => inner.remove(...args),
      summarise: (...args) => {
        summariseCalls += 1;
        return inner.summarise(...args);
      },
    };

    const result = await readHistory(
      { memberships, messages, reactions: countingReactions },
      { conversationId: 'convo-1', callerId: 'member-1', beforeSeq: null, limit: 50 },
    );

    expect(isOk(result)).toBe(true);
    expect(summariseCalls).toBe(1);
  });

  it('no `reactions` port → history is unchanged, no error (T1b — partial deploy)', async () => {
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
    const messages = new FakeMessageRepository([message(1)]);

    const result = await readHistory(
      { memberships, messages },
      { conversationId: 'convo-1', callerId: 'member-1', beforeSeq: null, limit: 50 },
    );

    expect(result.ok && result.value.messages.map((m) => m.seq)).toEqual([1]);
    expect(result.ok && result.value.reactions.size).toBe(0);
  });
});
