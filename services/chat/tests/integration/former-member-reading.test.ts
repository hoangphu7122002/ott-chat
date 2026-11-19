import { describe, expect, it } from 'vitest';
import { systemClock } from '@ott/kernel';
import { createConversationBrowser } from '@chat/adapters/outbound/store/conversation-browser.js';
import { createConversationPreferenceRepository } from '@chat/adapters/outbound/store/preference-repository.js';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createMembershipRepository } from '@chat/adapters/outbound/store/membership-repository.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { listMedia, searchMessages } from '@chat/application/browse-conversation.js';
import { deleteConversationForUser } from '@chat/application/delete-conversation.js';
import { readHistory } from '@chat/application/read-history.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
  sql,
  testUserId,
} from './support.js';

/**
 * BUG-015, D-163 against real Postgres: someone who left a group reads, read-only,
 * what was said while they were in it, and nothing newer; added back, they read all
 * of it plus what was said while they were away.
 */

const conversations = createConversationRepository(db);
const memberships = createMembershipRepository(db);
const messages = createMessageRepository(db);
const browse = createConversationBrowser(db);
const preferences = createConversationPreferenceRepository(db);
const syncReader = createSyncReader(db);

const historyOf = async (conversationId: string, callerId: string): Promise<string[] | 'refused'> => {
  const result = await readHistory(
    { memberships, messages },
    { conversationId, callerId, beforeSeq: null, limit: 50 },
  );
  return result.ok ? result.value.messages.map((m) => m.body) : 'refused';
};

const listEntry = async (userId: string, conversationId: string) => {
  const result = await conversations.listForUser(userId);
  if (!result.ok) throw new Error(result.error.message);
  return result.value.find((e) => e.conversation.id === conversationId);
};

/** A group with `ann` in it from the start and three messages she was there for. */
const groupWithHistory = async () => {
  const group = await createTestGroupConversation();
  const ann = testUserId();
  const bob = testUserId();
  await addTestMember(group.id, ann);
  await addTestMember(group.id, bob);
  await createTestMessage(group.id, { senderId: bob, body: 'one' });
  await createTestMessage(group.id, { senderId: ann, body: 'two' });
  const three = await createTestMessage(group.id, { senderId: bob, body: 'three' });
  return { conversationId: group.id, ann, bob, lastWhileIn: three.seq };
};

describe('leaving a group (BUG-015, D-163)', () => {
  it('seals the head at the moment of leaving, in the same statement as deleted_at', async () => {
    const { conversationId, ann, lastWhileIn } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());

    const former = await memberships.findIncludingFormer(conversationId, ann);
    expect(former.ok && former.value).toMatchObject({ leftAtSeq: lastWhileIn });
    expect(former.ok && former.value?.deletedAt).not.toBeNull();
    // Still not live: find (the authorisation read for sending and delivery) refuses.
    const live = await memberships.find(conversationId, ann);
    expect(live.ok && live.value).toBeNull();
  });

  it('a former member reads everything up to the leave and nothing sent after', async () => {
    const { conversationId, ann, bob } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());
    await createTestMessage(conversationId, { senderId: bob, body: 'while ann is away' });

    expect(await historyOf(conversationId, ann)).toEqual(['three', 'two', 'one']);
    // The people who stayed see all of it.
    expect(await historyOf(conversationId, bob)).toEqual(['while ann is away', 'three', 'two', 'one']);
  });

  it('a stranger, and a former member nothing sealed (an erased account), read nothing', async () => {
    const { conversationId, ann } = await groupWithHistory();
    expect(await historyOf(conversationId, testUserId())).toBe('refused');

    await sql`update chat.conversation_members set deleted_at = now()
               where conversation_id = ${conversationId} and user_id = ${ann}`;
    expect(await historyOf(conversationId, ann)).toBe('refused');
  });

  it('a former member is delivered nothing: /sync returns no message, new or old', async () => {
    const { conversationId, ann, bob } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());
    await createTestMessage(conversationId, { senderId: bob, body: 'news' });

    const synced = await syncReader.messagesSince(ann, 0, 100);
    expect(synced.ok && synced.value.filter((e) => e.message.conversationId === conversationId)).toEqual([]);
  });

  it('gallery and search honour the same ceiling', async () => {
    const group = await createTestGroupConversation();
    const ann = testUserId();
    await addTestMember(group.id, ann);
    await createTestMessage(group.id, { body: 'tran in' });
    await memberships.remove(group.id, ann, new Date());
    const after = await createTestMessage(group.id, { body: 'tran out' });

    const found = await searchMessages(
      { memberships, browse },
      { conversationId: group.id, callerId: ann, query: 'tran', beforeSeq: null, limit: 10 },
    );
    expect(found.ok && found.value.items.map((m) => m.body)).toEqual(['tran in']);
    expect(found.ok && found.value.items.map((m) => m.seq)).not.toContain(after.seq);

    const media = await listMedia(
      { memberships, browse },
      { conversationId: group.id, callerId: ann, kind: 'image', beforeSeq: null, limit: 10 },
    );
    expect(media.ok).toBe(true);
  });

  it('a media key sent after the leave is not viewable by the former member', async () => {
    const group = await createTestGroupConversation();
    const ann = testUserId();
    await addTestMember(group.id, ann);
    const insertImage = async (key: string) => {
      const { uuidv7 } = await import('@ott/kernel');
      const rows = await sql<{ seq: string }[]>`
        insert into chat.messages (id, conversation_id, sender_id, kind, body, media_key, media_meta, client_msg_id)
        values (${uuidv7()}, ${group.id}, ${testUserId()}, 'image', '', ${key},
                ${JSON.stringify({ contentType: 'image/webp', sizeBytes: 1 })}::jsonb, ${uuidv7()})
        returning seq`;
      return Number(rows[0]?.seq);
    };
    const inKey = `uploads/in-${testUserId()}`;
    const outKey = `uploads/out-${testUserId()}`;
    await insertImage(inKey);
    await memberships.remove(group.id, ann, new Date());
    await insertImage(outKey);
    const former = await memberships.findIncludingFormer(group.id, ann);
    if (!former.ok || former.value === null) throw new Error('expected the former membership');
    const { joinedAtSeq, leftAtSeq } = former.value;

    const seen = await messages.mediaBelongsToConversation(group.id, inKey, joinedAtSeq, leftAtSeq ?? null);
    const unseen = await messages.mediaBelongsToConversation(
      group.id,
      outKey,
      joinedAtSeq,
      leftAtSeq ?? null,
    );
    expect(seen.ok && seen.value).toBe(true);
    expect(unseen.ok && unseen.value).toBe(false);
  });
});

describe('the conversation list after leaving (D-163)', () => {
  it('keeps the thread, flagged left, with no unread and a preview no newer than the leave', async () => {
    const { conversationId, ann, bob } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());
    await createTestMessage(conversationId, { senderId: bob, body: 'while ann is away' });

    const entry = await listEntry(ann, conversationId);
    expect(entry?.left).toBe(true);
    expect(entry?.unreadCount).toBe(0);
    expect(entry?.lastMessage?.body).toBe('three');
    // Someone still in is unaffected: not flagged, and they have the news unread.
    const bobEntry = await listEntry(bob, conversationId);
    expect(bobEntry?.left).toBe(false);
    expect(bobEntry?.lastMessage?.body).toBe('while ann is away');
  });

  it('can be deleted from the list by the former member, and stays out', async () => {
    const { conversationId, ann, bob } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());

    const deleted = await deleteConversationForUser(
      { conversations, memberships, preferences, clock: systemClock },
      { conversationId, callerId: ann },
    );
    expect(deleted.ok).toBe(true);
    expect(await listEntry(ann, conversationId)).toBeUndefined();

    await createTestMessage(conversationId, { senderId: bob, body: 'later' });
    expect(await listEntry(ann, conversationId)).toBeUndefined();
  });
});

describe('rejoining a group (BUG-015, D-163)', () => {
  it('sees what she saw before, what was said while she was away, and what comes next', async () => {
    const { conversationId, ann, bob } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());
    await createTestMessage(conversationId, { senderId: bob, body: 'gap one' });
    await createTestMessage(conversationId, { senderId: bob, body: 'gap two' });

    const added = await memberships.add(conversationId, ann, { value: 'member' }, 0, new Date());
    expect(added.ok).toBe(true);
    await createTestMessage(conversationId, { senderId: bob, body: 'after rejoin' });

    expect(await historyOf(conversationId, ann)).toEqual([
      'after rejoin',
      'gap two',
      'gap one',
      'three',
      'two',
      'one',
    ]);
    const live = await memberships.find(conversationId, ann);
    expect(live.ok && live.value).toMatchObject({ leftAtSeq: null, deletedAt: null });
  });

  it('the gap is history, not unread; only what comes after counts', async () => {
    const { conversationId, ann, bob } = await groupWithHistory();
    await memberships.remove(conversationId, ann, new Date());
    await createTestMessage(conversationId, { senderId: bob, body: 'gap' });
    await memberships.add(conversationId, ann, { value: 'member' }, 0, new Date());
    expect((await listEntry(ann, conversationId))?.unreadCount).toBe(0);

    await createTestMessage(conversationId, { senderId: bob, body: 'fresh' });
    const entry = await listEntry(ann, conversationId);
    expect(entry?.unreadCount).toBe(1);
    expect(entry?.left).toBe(false);
  });

  it('keeps the floor she first joined at: a member who joined late does not gain the earlier history', async () => {
    const group = await createTestGroupConversation();
    await createTestMessage(group.id, { body: 'before she joined' });
    const ann = testUserId();
    await memberships.add(group.id, ann, { value: 'member' }, 0, new Date());
    await createTestMessage(group.id, { body: 'while in' });
    await memberships.remove(group.id, ann, new Date());
    await memberships.add(group.id, ann, { value: 'member' }, 0, new Date());

    expect(await historyOf(group.id, ann)).toEqual(['while in']);
  });
});
