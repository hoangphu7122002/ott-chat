import { describe, expect, it } from 'vitest';
import { err, invalid, ok, systemClock } from '@ott/kernel';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { addMember } from '@chat/application/add-member.js';
import { leaveGroup } from '@chat/application/leave-group.js';
import { listMembers } from '@chat/application/list-members.js';
import { removeMember } from '@chat/application/remove-member.js';
import { createGroup } from '@chat/application/create-group.js';
import { renameGroup } from '@chat/application/rename-group.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
  sql,
  testUserId,
} from './support.js';

/**
 * D-121 against real Postgres: what the fakes cannot prove — that the change
 * and its system message are one transaction, that `seq` (one global
 * identity counter) puts the line above a new member's floor, and that the
 * summary trigger, the unread count and `/sync` treat it as they should.
 */
const messages = createMessageRepository(db);
const transaction = createTransactionRunner(db);
const ports = { transaction, clock: systemClock };

const systemRows = async (conversationId: string) =>
  sql<{ seq: string; sender_id: string; body: string; system_event: unknown }[]>`
    select seq, sender_id, body, system_event from chat.messages
     where conversation_id = ${conversationId} and kind = 'system' order by seq`;

describe('appendSystem', () => {
  it('stores the event as jsonb, reads it back as a system Message, and previews as empty', async () => {
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner });

    const written = await messages.appendSystem(
      id,
      { type: 'renamed', actorId: owner, name: 'Film club' },
      new Date(),
    );
    if (!written.ok) throw new Error(written.error.message);

    expect(written.value.kind.value).toBe('system');
    expect(written.value.senderId).toBe(owner);
    expect(written.value.body).toBe('');
    expect(written.value.system).toEqual({ type: 'renamed', actorId: owner, name: 'Film club' });

    const [summary] = await sql<{ last_message_seq: string; last_message_preview: string }[]>`
      select last_message_seq, last_message_preview from chat.conversations where id = ${id}`;
    expect(Number(summary?.last_message_seq)).toBe(written.value.seq);
    expect(summary?.last_message_preview).toBe('');

    const history = await messages.historyBefore(id, null, 0, 10);
    expect(history.ok && history.value[0]?.system).toEqual({
      type: 'renamed',
      actorId: owner,
      name: 'Film club',
    });
  });
});

describe('the transaction runner', () => {
  it('rolls back every write when the work answers an error', async () => {
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner, name: 'Before' });

    const result = await transaction.run(async (stores) => {
      await stores.conversations.renameGroup(id, { value: 'After' });
      await stores.messages.appendSystem(id, { type: 'renamed', actorId: owner, name: 'After' }, new Date());
      return err(invalid('changed my mind'));
    });

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.message).toBe('changed my mind');
    const [row] = await sql<{ name: string }[]>`select name from chat.conversations where id = ${id}`;
    expect(row?.name).toBe('Before');
    expect(await systemRows(id)).toHaveLength(0);
  });

  it('rolls back when the work throws, and answers a failed Result', async () => {
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner, name: 'Before' });

    const result = await transaction.run(async (stores) => {
      await stores.conversations.renameGroup(id, { value: 'After' });
      throw new Error('boom');
    });

    expect(result.ok).toBe(false);
    const [row] = await sql<{ name: string }[]>`select name from chat.conversations where id = ${id}`;
    expect(row?.name).toBe('Before');
  });

  it('commits every write when the work answers ok', async () => {
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner, name: 'Before' });

    const result = await transaction.run(async (stores) => {
      await stores.conversations.renameGroup(id, { value: 'After' });
      return ok('done');
    });

    expect(result).toEqual({ ok: true, value: 'done' });
    const [row] = await sql<{ name: string }[]>`select name from chat.conversations where id = ${id}`;
    expect(row?.name).toBe('After');
  });
});

describe('group admin use cases, end to end (D-121)', () => {
  it('rename: the name and its line commit together', async () => {
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner });
    await addTestMember(id, owner, { role: 'owner' });

    const result = await renameGroup(ports, { conversationId: id, callerId: owner, name: 'Film club' });
    expect(result.ok).toBe(true);

    const rows = await systemRows(id);
    expect(rows.map((r) => r.system_event)).toEqual([{ type: 'renamed', actorId: owner, name: 'Film club' }]);
    expect(rows[0]?.sender_id).toBe(owner);
  });

  it('a refused rename writes neither the name nor a line', async () => {
    const owner = testUserId();
    const { id, name } = await createTestGroupConversation({ ownerId: owner });

    const result = await renameGroup(ports, { conversationId: id, callerId: testUserId(), name: 'Hijacked' });
    expect(result.ok).toBe(false);

    const [row] = await sql<{ name: string }[]>`select name from chat.conversations where id = ${id}`;
    expect(row?.name).toBe(name);
    expect(await systemRows(id)).toHaveLength(0);
  });

  it('add member: the new member sees members_added through their own history floor', async () => {
    const owner = testUserId();
    const newcomer = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner });
    await addTestMember(id, owner, { role: 'owner' });
    await createTestMessage(id, { senderId: owner, body: 'said before they joined' });
    // Another conversation talking in between is what broke #56: seq is global.
    const elsewhere = await createTestGroupConversation();
    await createTestMessage(elsewhere.id);

    const result = await addMember(ports, { conversationId: id, callerId: owner, targetUserId: newcomer });
    expect(result.ok).toBe(true);

    const [member] = await sql<{ joined_at_seq: string }[]>`
      select joined_at_seq from chat.conversation_members where conversation_id = ${id} and user_id = ${newcomer}`;
    const floor = Number(member?.joined_at_seq);
    const [line] = await systemRows(id);
    expect(Number(line?.seq)).toBeGreaterThan(floor);

    const history = await messages.historyBefore(id, null, floor, 50);
    if (!history.ok) throw new Error(history.error.message);
    expect(history.value.map((m) => m.system)).toEqual([
      { type: 'members_added', actorId: owner, userIds: [newcomer] },
    ]);
  });

  it('create group: every founder sees group_created', async () => {
    const owner = testUserId();
    const founder = testUserId();

    const created = await createGroup(ports, { ownerId: owner, name: 'Book club', memberIds: [founder] });
    if (!created.ok) throw new Error(created.error.message);

    const members = await sql<{ user_id: string; joined_at_seq: string }[]>`
      select user_id, joined_at_seq from chat.conversation_members where conversation_id = ${created.value.id}`;
    expect(members).toHaveLength(2);
    for (const member of members) {
      const history = await messages.historyBefore(created.value.id, null, Number(member.joined_at_seq), 50);
      expect(history.ok && history.value.map((m) => m.system)).toEqual([
        { type: 'group_created', actorId: owner, name: 'Book club' },
      ]);
    }
  });
});

describe('what a system message is not', () => {
  it('is never unread', async () => {
    const me = testUserId();
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner });
    await addTestMember(id, me);
    await addTestMember(id, owner, { role: 'owner' });
    await createTestMessage(id, { senderId: owner });
    await messages.appendSystem(id, { type: 'renamed', actorId: owner, name: 'Film club' }, new Date());

    const list = await createConversationRepository(db).listForUser(me);
    if (!list.ok) throw new Error(list.error.message);
    const row = list.value.find((entry) => entry.conversation.id === id);
    expect(row?.unreadCount).toBe(1);
  });

  it("is the list row's last message, carrying its event, still in one statement", async () => {
    const me = testUserId();
    const owner = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner });
    await addTestMember(id, me);
    await createTestMessage(id, { senderId: owner, body: 'hello' });
    await messages.appendSystem(id, { type: 'renamed', actorId: owner, name: 'Film club' }, new Date());

    const list = await createConversationRepository(db).listForUser(me);
    if (!list.ok) throw new Error(list.error.message);
    const row = list.value.find((entry) => entry.conversation.id === id);
    expect(row?.lastMessage?.kind.value).toBe('system');
    expect(row?.lastMessage?.body).toBe('');
    expect(row?.lastMessage?.system).toEqual({ type: 'renamed', actorId: owner, name: 'Film club' });
  });

  it('a user message as the last message carries no event', async () => {
    const me = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, me);
    await createTestMessage(id, { body: 'hello' });

    const list = await createConversationRepository(db).listForUser(me);
    if (!list.ok) throw new Error(list.error.message);
    expect(list.value.find((entry) => entry.conversation.id === id)?.lastMessage?.system).toBeNull();
  });

  it('is in /sync like any message, with its payload', async () => {
    const me = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, me);
    const written = await messages.appendSystem(
      id,
      { type: 'member_left', actorId: testUserId() },
      new Date(),
    );
    if (!written.ok) throw new Error(written.error.message);

    const delta = await createSyncReader(db).messagesSince(me, written.value.seq - 1, 100);
    if (!delta.ok) throw new Error(delta.error.message);
    const entry = delta.value.find((e) => e.message.id === written.value.id);
    expect(entry?.message.kind.value).toBe('system');
    expect(entry?.message.system).toEqual(written.value.system);
  });
});

describe('formerMembers: everyone who was ever a member and is not now (D-121)', () => {
  it('holds the removed, the left, and the added-then-removed; a re-added member is in members only', async () => {
    const owner = testUserId();
    const removed = testUserId();
    const left = testUserId();
    const addedThenRemoved = testUserId();
    const removedThenReadded = testUserId();
    const stays = testUserId();
    const { id } = await createTestGroupConversation({ ownerId: owner });
    await addTestMember(id, owner, { role: 'owner' });
    await addTestMember(id, removed);
    await addTestMember(id, left);
    await addTestMember(id, removedThenReadded);
    await addTestMember(id, stays);

    const call = (result: { ok: boolean }) => expect(result.ok).toBe(true);
    call(await removeMember(ports, { conversationId: id, callerId: owner, targetUserId: removed }));
    call(await leaveGroup(ports, { conversationId: id, userId: left }));
    call(await addMember(ports, { conversationId: id, callerId: owner, targetUserId: addedThenRemoved }));
    call(await removeMember(ports, { conversationId: id, callerId: owner, targetUserId: addedThenRemoved }));
    call(
      await removeMember(ports, { conversationId: id, callerId: owner, targetUserId: removedThenReadded }),
    );
    call(await addMember(ports, { conversationId: id, callerId: owner, targetUserId: removedThenReadded }));

    const listed = await listMembers(
      { memberships: createMembershipRepository(db) },
      { conversationId: id, callerId: owner },
    );
    if (!listed.ok) throw new Error(listed.error.message);

    const ids = (entries: readonly { membership: { userId: string } }[]) =>
      entries.map((entry) => entry.membership.userId).sort();
    expect(ids(listed.value.formerMembers)).toEqual([removed, left, addedThenRemoved].sort());
    expect(ids(listed.value.members)).toEqual([owner, removedThenReadded, stays].sort());

    // Every id a system line names resolves against members + formerMembers.
    const known = new Set([...ids(listed.value.members), ...ids(listed.value.formerMembers)]);
    const named = (await systemRows(id)).flatMap((row) => {
      const event = row.system_event as { actorId: string; userId?: string; userIds?: string[] };
      return [event.actorId, ...(event.userId === undefined ? [] : [event.userId]), ...(event.userIds ?? [])];
    });
    for (const userId of named) expect(known.has(userId)).toBe(true);
  });
});
