import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createConversationPreferenceRepository } from '@chat/adapters/outbound/store/preference-repository.js';
import { createReadStateRepository } from '@chat/adapters/outbound/store/read-state-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createTransactionRunner } from '@chat/adapters/outbound/store/transaction-runner.js';
import { pinMessage, unpinMessage, getPinnedMessage } from '@chat/application/pin-message.js';
import { forwardMessage } from '@chat/application/forward-message.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { systemClock } from '@ott/kernel';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
  softDeleteTestMember,
  sql,
  testUserId,
} from './support.js';

const conversations = createConversationRepository(db);
const memberships = createMembershipRepository(db);
const messages = createMessageRepository(db);
const preferences = createConversationPreferenceRepository(db);

/** A group with `members` live members, each with a message-free membership at floor 0. */
const groupOf = async (...members: string[]) => {
  const group = await createTestGroupConversation({ ownerId: members[0] ?? testUserId() });
  for (const member of members) await addTestMember(group.id, member);
  return group;
};

const listedIds = async (userId: string): Promise<string[]> => {
  const result = await conversations.listForUser(userId);
  if (!result.ok) throw new Error(result.error.message);
  return result.value.map((entry) => entry.conversation.id);
};

describe('conversation preferences: the caller’s own pin and mute', () => {
  it('sorts pinned conversations first, newest pin first, for that member only', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const first = await groupOf(ann, bob);
    const second = await groupOf(ann, bob);
    const third = await groupOf(ann, bob);
    // activity order, oldest to newest: first, second, third  → list order: third, second, first
    await createTestMessage(first.id);
    await createTestMessage(second.id);
    await createTestMessage(third.id);
    expect(await listedIds(ann)).toEqual([third.id, second.id, first.id]);

    await preferences.set(first.id, ann, { pinnedAt: new Date('2026-01-01T00:00:00Z') });
    await preferences.set(second.id, ann, { pinnedAt: new Date('2026-01-02T00:00:00Z') });

    // Ann: pinned (newest pin first), then the rest by activity.
    expect(await listedIds(ann)).toEqual([second.id, first.id, third.id]);
    // Bob pinned nothing: his order is untouched.
    expect(await listedIds(bob)).toEqual([third.id, second.id, first.id]);
  });

  it('reports pinnedAt and mutedAt on the list entry, and null when off', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    const when = new Date('2026-03-04T05:06:07.000Z');
    await preferences.set(group.id, ann, { pinnedAt: when, mutedAt: when });

    const listed = await conversations.listForUser(ann);
    expect(listed.ok && listed.value.find((e) => e.conversation.id === group.id)?.preferences).toMatchObject({
      pinnedAt: when,
      mutedAt: when,
    });

    await preferences.set(group.id, ann, { pinnedAt: null, mutedAt: null });
    const cleared = await conversations.listForUser(ann);
    expect(
      cleared.ok && cleared.value.find((e) => e.conversation.id === group.id)?.preferences,
    ).toMatchObject({
      pinnedAt: null,
      mutedAt: null,
    });
  });

  it('keeps the first timestamp when the same pin is set twice, and leaves the other column alone', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    const first = new Date('2026-01-01T00:00:00Z');
    await preferences.set(group.id, ann, { pinnedAt: first });
    await preferences.set(group.id, ann, { pinnedAt: new Date('2026-06-01T00:00:00Z'), mutedAt: first });

    const rows = await sql<{ pinned_at: string | Date; muted_at: string | Date }[]>`
      select pinned_at, muted_at from chat.conversation_members
       where conversation_id = ${group.id} and user_id = ${ann}`;
    expect(new Date(rows[0]?.pinned_at ?? 0).toISOString()).toBe(first.toISOString());
    expect(new Date(rows[0]?.muted_at ?? 0).toISOString()).toBe(first.toISOString());
  });

  it('does not touch a member who has left', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    await softDeleteTestMember(group.id, ann);
    await preferences.set(group.id, ann, { pinnedAt: new Date() });

    const rows = await sql<{ pinned_at: string | Date | null }[]>`
      select pinned_at from chat.conversation_members
       where conversation_id = ${group.id} and user_id = ${ann}`;
    expect(rows[0]?.pinned_at).toBeNull();
  });

  it('counts a user’s pins, other than the one asked about, over live memberships only', async () => {
    const ann = testUserId();
    const a = await groupOf(ann);
    const b = await groupOf(ann);
    const gone = await groupOf(ann);
    for (const group of [a, b, gone]) await preferences.set(group.id, ann, { pinnedAt: new Date() });
    await softDeleteTestMember(gone.id, ann);

    const counted = await preferences.countPinned(ann, a.id);
    expect(counted.ok && counted.value).toBe(1); // b only: a is excepted, gone has left
  });
});

describe('pinning a message', () => {
  const ports = () => ({
    transaction: createTransactionRunner(db),
    clock: systemClock,
  });

  it('stores the pin and its system line in one transaction, and reads it back', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    const message = await createTestMessage(group.id, { body: 'remember this' });

    const pinned = await pinMessage(ports(), {
      conversationId: group.id,
      callerId: ann,
      messageId: message.id,
    });
    expect(pinned.ok).toBe(true);

    const read = await getPinnedMessage(
      { conversations, memberships, messages },
      { conversationId: group.id, callerId: ann },
    );
    expect(read.ok && read.value?.body).toBe('remember this');

    const lines = await sql<{ system_event: { type: string; messageId?: string } }[]>`
      select system_event from chat.messages
       where conversation_id = ${group.id} and kind = 'system'`;
    expect(lines.map((row) => row.system_event)).toEqual([
      { type: 'message_pinned', actorId: ann, messageId: message.id },
    ]);
  });

  it('stops reporting the pin once the message is retracted, and unpin clears it', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    const message = await createTestMessage(group.id);
    await pinMessage(ports(), { conversationId: group.id, callerId: ann, messageId: message.id });

    await messages.retract(message.id, ann, null, new Date());
    const afterRetract = await getPinnedMessage(
      { conversations, memberships, messages },
      { conversationId: group.id, callerId: ann },
    );
    expect(afterRetract.ok && afterRetract.value).toBeNull();

    const other = await createTestMessage(group.id);
    await pinMessage(ports(), { conversationId: group.id, callerId: ann, messageId: other.id });
    const unpinned = await unpinMessage(ports(), { conversationId: group.id, callerId: ann });
    expect(unpinned.ok).toBe(true);
    const rows = await sql<{ pinned_message_id: string | null }[]>`
      select pinned_message_id from chat.conversations where id = ${group.id}`;
    expect(rows[0]?.pinned_message_id).toBeNull();
  });

  it('rolls the pin back when it fails, leaving no line behind', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    const elsewhere = await groupOf(ann);
    const foreign = await createTestMessage(elsewhere.id);

    const result = await pinMessage(ports(), {
      conversationId: group.id,
      callerId: ann,
      messageId: foreign.id,
    });
    expect(result.ok).toBe(false);
    const lines =
      await sql`select 1 from chat.messages where conversation_id = ${group.id} and kind = 'system'`;
    expect(lines).toHaveLength(0);
  });
});

describe('forwarding a message', () => {
  it('stores the original’s id on the copy, and a forward of a forward still points at the first', async () => {
    const ann = testUserId();
    const source = await groupOf(ann);
    const middle = await groupOf(ann);
    const last = await groupOf(ann);
    const original = await createTestMessage(source.id, { body: 'pass it on' });
    const deps = { conversations, memberships, messages, clock: systemClock };

    const first = await forwardMessage(deps, {
      callerId: ann,
      sourceConversationId: source.id,
      messageId: original.id,
      targetConversationId: middle.id,
      clientMsgId: uuidv7(),
    });
    if (!first.ok) throw new Error(first.error.message);
    expect(first.value).toMatchObject({ conversationId: middle.id, senderId: ann, body: 'pass it on' });

    const second = await forwardMessage(deps, {
      callerId: ann,
      sourceConversationId: middle.id,
      messageId: first.value.id,
      targetConversationId: last.id,
      clientMsgId: uuidv7(),
    });
    expect(second.ok && second.value.forwardedFromId).toBe(original.id);

    const found = await messages.findById(first.value.id);
    expect(found.ok && found.value.forwardedFromId).toBe(original.id);
    const plain = await messages.findById(original.id);
    expect(plain.ok && plain.value.forwardedFromId).toBeNull();
  });

  it('is idempotent on the new clientMsgId', async () => {
    const ann = testUserId();
    const source = await groupOf(ann);
    const target = await groupOf(ann);
    const original = await createTestMessage(source.id);
    const deps = { conversations, memberships, messages, clock: systemClock };
    const input = {
      callerId: ann,
      sourceConversationId: source.id,
      messageId: original.id,
      targetConversationId: target.id,
      clientMsgId: uuidv7(),
    };

    const a = await forwardMessage(deps, input);
    const b = await forwardMessage(deps, input);
    expect(a.ok && b.ok && a.value.id === b.value.id).toBe(true);
  });
});

describe('archive and mark-unread (FR-2.11, D-171)', () => {
  const prefsOf = async (userId: string, conversationId: string) => {
    const result = await conversations.listForUser(userId);
    if (!result.ok) throw new Error(result.error.message);
    return result.value.find((entry) => entry.conversation.id === conversationId)?.preferences;
  };

  it('archives for that member only, and a newer message brings the thread back', async () => {
    const ann = testUserId();
    const bob = testUserId();
    const group = await groupOf(ann, bob);
    await createTestMessage(group.id);

    await preferences.set(group.id, ann, { archivedAt: new Date() });
    expect((await prefsOf(ann, group.id))?.archivedAt).not.toBeNull();
    expect((await prefsOf(bob, group.id))?.archivedAt).toBeNull();
    // Still listed: the client draws the Archived section from the flag.
    expect(await listedIds(ann)).toContain(group.id);

    await createTestMessage(group.id);
    expect((await prefsOf(ann, group.id))?.archivedAt).toBeNull();
  });

  it('archiving twice keeps the first head; unarchiving clears it', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    await createTestMessage(group.id);
    const first = new Date('2026-01-01T00:00:00Z');
    await preferences.set(group.id, ann, { archivedAt: first });
    await preferences.set(group.id, ann, { archivedAt: new Date('2026-06-01T00:00:00Z') });
    expect((await prefsOf(ann, group.id))?.archivedAt).toEqual(first);

    await preferences.set(group.id, ann, { archivedAt: null });
    expect((await prefsOf(ann, group.id))?.archivedAt).toBeNull();
  });

  it('marked-unread survives until the thread is opened (mark-read), even at the head', async () => {
    const ann = testUserId();
    const group = await groupOf(ann);
    const sent = await createTestMessage(group.id);
    const readState = createReadStateRepository(db);
    await readState.markRead(group.id, ann, sent.seq);

    await preferences.set(group.id, ann, { markedUnreadAt: new Date() });
    expect((await prefsOf(ann, group.id))?.markedUnreadAt).not.toBeNull();

    // The read mark does not move (already at the head); the flag is cleared anyway.
    const marked = await readState.markRead(group.id, ann, sent.seq);
    expect(marked.ok && marked.value.advanced).toBe(false);
    expect((await prefsOf(ann, group.id))?.markedUnreadAt).toBeNull();
  });

  it('does not touch a member who has left, and deleting the thread clears both', async () => {
    const ann = testUserId();
    const gone = testUserId();
    const group = await groupOf(ann, gone);
    await softDeleteTestMember(group.id, gone);
    await preferences.set(group.id, gone, { archivedAt: new Date(), markedUnreadAt: new Date() });
    const rows = await sql<{ archived_at: unknown; marked_unread_at: unknown }[]>`
      select archived_at, marked_unread_at from chat.conversation_members
       where conversation_id = ${group.id} and user_id = ${gone}`;
    expect(rows[0]).toEqual({ archived_at: null, marked_unread_at: null });

    await preferences.set(group.id, ann, { archivedAt: new Date(), markedUnreadAt: new Date() });
    await preferences.hide(group.id, ann, new Date());
    const after = await sql<{ archived_at: unknown; marked_unread_at: unknown }[]>`
      select archived_at, marked_unread_at from chat.conversation_members
       where conversation_id = ${group.id} and user_id = ${ann}`;
    expect(after[0]).toEqual({ archived_at: null, marked_unread_at: null });
  });
});
