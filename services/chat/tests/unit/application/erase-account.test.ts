import { describe, expect, it } from 'vitest';
import { eraseAccount } from '@chat/application/erase-account.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { Membership } from '@chat/domain/membership.js';
import { FakeAccountErasureStore } from '@chat/tests/unit/erasure-fakes.js';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  groupChangePorts,
  systemMessages,
} from '@chat/tests/unit/fakes.js';

const NOW = new Date('2026-02-01T00:00:00Z');
const at = (day: number): Date => new Date(Date.UTC(2026, 0, day));

const group = (id: string, ownerId: string): Conversation => ({
  id,
  kind: { value: 'group' },
  directKey: null,
  groupName: { value: id },
  avatarUrl: null,
  ownerId,
  createdAt: at(1),
  deletedAt: null,
});

const direct = (id: string): Conversation => ({
  id,
  kind: { value: 'direct' },
  directKey: id,
  groupName: null,
  avatarUrl: null,
  ownerId: null,
  createdAt: at(1),
  deletedAt: null,
});

const member = (conversationId: string, userId: string, owner = false): Membership => ({
  conversationId,
  userId,
  role: { value: owner ? 'owner' : 'member' },
  joinedAtSeq: 1,
  lastReadSeq: 0,
  lastDeliveredSeq: 0,
  deletedAt: null,
});

/**
 * `gone` owns `solo` (alone) and `shared` (with `old` and `new`), is a plain
 * member of `theirs` (owned by `old`), and has a direct conversation with `old`.
 */
const scenario = () => {
  const conversations = new FakeConversationRepository([
    group('solo', 'gone'),
    group('shared', 'gone'),
    group('theirs', 'old'),
    direct('dm'),
  ]);
  const memberships = new FakeMembershipRepository([
    member('solo', 'gone', true),
    member('shared', 'gone', true),
    member('shared', 'new'),
    member('shared', 'old'),
    member('theirs', 'old', true),
    member('theirs', 'gone'),
    member('dm', 'gone'),
    member('dm', 'old'),
  ]);
  const ids = ['solo', 'shared', 'theirs', 'dm'];
  const erasure = new FakeAccountErasureStore(conversations, memberships, ids, {
    'shared:old': at(2),
    'shared:new': at(8),
  });
  const connections = new FakeConnectionRepository();
  const base = groupChangePorts({ conversations, memberships }, NOW);
  return { ports: { ...base, erasure, connections }, conversations, memberships, erasure, connections, base };
};

const live = async (memberships: FakeMembershipRepository, conversationId: string, userId: string) => {
  const found = await memberships.find(conversationId, userId);
  return found.ok && found.value !== null;
};

describe('eraseAccount (FR-1.12, FR-2.5, D-147)', () => {
  it('a group they own passes to the member who has been there longest, then they leave it', async () => {
    const { ports, conversations, memberships, base } = scenario();

    const result = await eraseAccount(ports, { userId: 'gone' });

    expect(result.ok).toBe(true);
    const shared = await conversations.findById('shared');
    expect(shared.ok && shared.value.ownerId).toBe('old');
    expect(await live(memberships, 'shared', 'gone')).toBe(false);
    expect(await live(memberships, 'shared', 'old')).toBe(true);
    expect(systemMessages(base.messages).map((m) => m.system)).toEqual([
      { type: 'owner_transferred', actorId: 'gone', userId: 'old' },
      { type: 'member_left', actorId: 'gone' },
      { type: 'member_left', actorId: 'gone' }, // `theirs`
    ]);
  });

  it('a group with nobody else in it is closed, with no line written', async () => {
    const { ports, erasure } = scenario();

    await eraseAccount(ports, { userId: 'gone' });

    expect(erasure.closed).toEqual(['solo']);
  });

  it('every other membership goes: a plain group and the direct conversation', async () => {
    const { ports, memberships } = scenario();

    await eraseAccount(ports, { userId: 'gone' });

    for (const id of ['solo', 'shared', 'theirs', 'dm'])
      expect(await live(memberships, id, 'gone')).toBe(false);
    expect(await live(memberships, 'dm', 'old')).toBe(true); // the other side keeps theirs
  });

  it('open connections are forgotten so nothing is pushed to the account', async () => {
    const { ports, connections } = scenario();
    await connections.register('gone', 'c1', NOW);
    await connections.register('gone', 'c2', NOW);
    await connections.register('old', 'c3', NOW);

    await eraseAccount(ports, { userId: 'gone' });

    expect([...connections.forgotten].sort()).toEqual(['c1', 'c2']);
  });

  it('runs every erasure: attachments, reactions and the scrub', async () => {
    const { ports, erasure } = scenario();

    await eraseAccount(ports, { userId: 'gone' });

    expect(erasure.calls).toEqual(expect.arrayContaining(['retractAttachments', 'removeReactions', 'scrub']));
  });

  it('is idempotent: a second run changes nothing and writes no second line', async () => {
    const { ports, base, erasure } = scenario();
    await eraseAccount(ports, { userId: 'gone' });
    const lines = systemMessages(base.messages).length;

    const again = await eraseAccount(ports, { userId: 'gone' });

    expect(again.ok).toBe(true);
    expect(systemMessages(base.messages)).toHaveLength(lines);
    expect(erasure.closed).toEqual(['solo']);
  });

  it('resumes after a crash: ownership moved but the leave did not — the rerun leaves, never re-transfers', async () => {
    const { ports, conversations, memberships, base } = scenario();
    await conversations.transferOwnership('shared', 'old'); // the half that happened before the crash

    const result = await eraseAccount(ports, { userId: 'gone' });

    expect(result.ok).toBe(true);
    expect(await live(memberships, 'shared', 'gone')).toBe(false);
    expect(systemMessages(base.messages).map((m) => m.system?.type)).not.toContain('owner_transferred');
  });

  it('a store failure is returned so the record is redelivered, and later steps do not run', async () => {
    const { ports, erasure } = scenario();
    erasure.failOn = 'removeMemberships';

    const result = await eraseAccount(ports, { userId: 'gone' });

    expect(result.ok).toBe(false);
    expect(erasure.calls).not.toContain('scrub');
  });
});
