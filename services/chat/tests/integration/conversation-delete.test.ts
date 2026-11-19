import { describe, expect, it } from 'vitest';
import { systemClock } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createConversationPreferenceRepository } from '@chat/adapters/outbound/store/preference-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { deleteConversationForUser } from '@chat/application/delete-conversation.js';
import { readHistory } from '@chat/application/read-history.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestMessage,
  db,
  sql,
  testUserId,
} from './support.js';

const conversations = createConversationRepository(db);
const memberships = createMembershipRepository(db);
const messages = createMessageRepository(db);
const preferences = createConversationPreferenceRepository(db);
const syncReader = createSyncReader(db);
const ports = { conversations, memberships, preferences, clock: systemClock };

const direct = async (a: string, b: string) => {
  const conversation = await createTestDirectConversation();
  await addTestMember(conversation.id, a);
  await addTestMember(conversation.id, b);
  return conversation;
};

const listOf = async (userId: string) => {
  const result = await conversations.listForUser(userId);
  if (!result.ok) throw new Error(result.error.message);
  return result.value;
};

const historyOf = async (conversationId: string, userId: string): Promise<string[]> => {
  const result = await readHistory(
    { memberships, messages },
    { conversationId, callerId: userId, beforeSeq: null, limit: 50 },
  );
  if (!result.ok) throw new Error(result.error.message);
  return result.value.messages.map((m) => m.body);
};

describe('delete a conversation from my own list (BUG-010)', () => {
  it('hides it for the caller, and leaves the peer’s list and history untouched', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    await createTestMessage(convo.id, { senderId: bob, body: 'one' });
    await createTestMessage(convo.id, { senderId: ann, body: 'two' });

    const deleted = await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });
    expect(deleted.ok).toBe(true);

    expect((await listOf(ann)).map((e) => e.conversation.id)).not.toContain(convo.id);
    const bobEntry = (await listOf(bob)).find((e) => e.conversation.id === convo.id);
    expect(bobEntry?.lastMessage?.body).toBe('two');
    expect(await historyOf(convo.id, bob)).toEqual(['two', 'one']);
  });

  it('keeps the caller a live member, so a group still reaches them', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });

    const found = await memberships.find(convo.id, ann);
    expect(found.ok && found.value !== null && found.value.deletedAt === null).toBe(true);
  });

  it('brings it back on a new message from the peer, with only what came after', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    await createTestMessage(convo.id, { senderId: bob, body: 'old 1' });
    await createTestMessage(convo.id, { senderId: bob, body: 'old 2' });
    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });
    expect((await listOf(ann)).map((e) => e.conversation.id)).not.toContain(convo.id);

    await createTestMessage(convo.id, { senderId: bob, body: 'new' });

    const entry = (await listOf(ann)).find((e) => e.conversation.id === convo.id);
    expect(entry?.lastMessage?.body).toBe('new');
    expect(entry?.unreadCount).toBe(1); // the cleared two are not unread
    expect(await historyOf(convo.id, ann)).toEqual(['new']); // the old history never returns
  });

  it('does not bring cleared history back through delta sync', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    await createTestMessage(convo.id, { senderId: bob, body: 'old' });
    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });
    await createTestMessage(convo.id, { senderId: bob, body: 'new' });

    const synced = await syncReader.messagesSince(ann, 0, 500);
    if (!synced.ok) throw new Error(synced.error.message);
    const bodies = synced.value
      .filter((e) => e.message.conversationId === convo.id)
      .map((e) => e.message.body);
    expect(bodies).toEqual(['new']);
  });

  it('a second delete clears what arrived since', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });
    await createTestMessage(convo.id, { senderId: bob, body: 'later' });
    expect((await listOf(ann)).map((e) => e.conversation.id)).toContain(convo.id);

    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });
    expect((await listOf(ann)).map((e) => e.conversation.id)).not.toContain(convo.id);
    expect(await historyOf(convo.id, ann)).toEqual([]);
  });

  it('unpins what it hides, and unhide shows an empty thread without restoring history', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    await createTestMessage(convo.id, { senderId: bob, body: 'old' });
    await preferences.set(convo.id, ann, { pinnedAt: new Date() });
    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });

    const [row] = await sql<
      { pinned_at: string | null; last_read_seq: string; cleared_before_seq: string }[]
    >`
      select pinned_at, last_read_seq, cleared_before_seq from chat.conversation_members
       where conversation_id = ${convo.id} and user_id = ${ann}`;
    expect(row?.pinned_at).toBeNull();
    expect(Number(row?.last_read_seq)).toBe(Number(row?.cleared_before_seq));

    await preferences.unhide(convo.id, ann);
    const entry = (await listOf(ann)).find((e) => e.conversation.id === convo.id);
    expect(entry).toBeDefined();
    expect(entry?.lastMessage).toBeNull();
    expect(await historyOf(convo.id, ann)).toEqual([]);
  });

  it('a stranger is refused', async () => {
    const convo = await direct(testUserId(), testUserId());
    const result = await deleteConversationForUser(ports, {
      conversationId: convo.id,
      callerId: testUserId(),
    });
    expect(result.ok).toBe(false);
  });

  it('re-adding a member who left shows the thread again but keeps the clear (D-163 over D-158)', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const convo = await direct(ann, bob);
    const last = await createTestMessage(convo.id, { senderId: bob, body: 'before the delete' });
    const headAtDelete = last.seq;
    await deleteConversationForUser(ports, { conversationId: convo.id, callerId: ann });
    await memberships.remove(convo.id, ann, new Date());
    await memberships.add(convo.id, ann, { value: 'member' }, 0, new Date());

    const [row] = await sql<{ hidden_at: string | null; cleared_before_seq: string }[]>`
      select hidden_at, cleared_before_seq from chat.conversation_members
       where conversation_id = ${convo.id} and user_id = ${ann}`;
    expect(row?.hidden_at).toBeNull();
    // Deleting a thread was the member's own choice; leaving and rejoining does not undo it.
    expect(Number(row?.cleared_before_seq)).toBe(headAtDelete);
  });
});
