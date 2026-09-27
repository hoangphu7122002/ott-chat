import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestGroupConversation,
  db,
  softDeleteTestConversation,
  softDeleteTestMember,
  sql,
  testUserId,
} from './support.js';

const repository = createConversationRepository(db);

describe('the conversation repository: createDirect + findById', () => {
  it('finds a direct conversation it just created', async () => {
    const id = uuidv7();
    const directKey = `${id}:direct`;
    const now = new Date();

    const created = await repository.createDirect(id, directKey, now);
    const found = await repository.findById(id);

    expect(created.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.id).toBe(id);
    expect(found.value.kind.value).toBe('direct');
    expect(found.value.directKey).toBe(directKey);
    expect(found.value.groupName).toBeNull();
    expect(found.value.ownerId).toBeNull();
    expect(found.value.deletedAt).toBeNull();
  });
});

describe('the conversation repository: findById', () => {
  it('reports not found for an id that was never created', async () => {
    const result = await repository.findById(uuidv7());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });

  it('reports not found for a soft-deleted conversation', async () => {
    const { id } = await createTestDirectConversation();
    await softDeleteTestConversation(id);

    const result = await repository.findById(id);

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the conversation repository: findDirectByKey', () => {
  it('returns null, not an error, when no conversation has that key', async () => {
    const result = await repository.findDirectByKey(`nobody:${uuidv7()}`);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toBeNull();
  });

  it('finds the direct conversation with that key', async () => {
    const { id, directKey } = await createTestDirectConversation();

    const result = await repository.findDirectByKey(directKey);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.id).toBe(id);
  });
});

describe('the conversation repository: createGroup', () => {
  it('creates a group with a name and an owner', async () => {
    const ownerId = testUserId();
    const id = uuidv7();

    const created = await repository.createGroup(id, { value: 'Study group' }, ownerId, new Date());

    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.kind.value).toBe('group');
    expect(created.value.groupName?.value).toBe('Study group');
    expect(created.value.ownerId).toBe(ownerId);
    expect(created.value.directKey).toBeNull();
  });
});

describe('the conversation repository: renameGroup', () => {
  it('renames a group that exists', async () => {
    const { id } = await createTestGroupConversation();

    const renamed = await repository.renameGroup(id, { value: 'New name' });
    const found = await repository.findById(id);

    expect(renamed.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.groupName?.value).toBe('New name');
  });

  it('reports not found when the conversation does not exist', async () => {
    const result = await repository.renameGroup(uuidv7(), { value: 'Nobody' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

describe('the conversation repository: transferOwnership', () => {
  it('transfers ownership to another member', async () => {
    const { id } = await createTestGroupConversation();
    const newOwnerId = testUserId();

    const transferred = await repository.transferOwnership(id, newOwnerId);
    const found = await repository.findById(id);

    expect(transferred.ok).toBe(true);
    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.ownerId).toBe(newOwnerId);
  });

  it('reports not found when the conversation does not exist', async () => {
    const result = await repository.transferOwnership(uuidv7(), testUserId());

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe('NOT_FOUND');
  });
});

/**
 * Inserts a message row directly, with the columns `support.ts`'s
 * `createTestMessage` does not expose — `kind`, and the retraction and
 * soft-delete marks. Local to this file: `support.ts` is shared with four other
 * test files and is outside this ticket's scope.
 */
const insertMessage = async (
  conversationId: string,
  overrides: {
    readonly senderId?: string;
    readonly kind?: string;
    readonly body?: string | null;
    readonly retracted?: boolean;
    readonly deleted?: boolean;
  } = {},
): Promise<number> => {
  const id = uuidv7();
  const rows = await sql<{ seq: string }[]>`
    insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id, retracted_at, deleted_at)
    values (
      ${id},
      ${conversationId},
      ${overrides.senderId ?? testUserId()},
      ${overrides.kind ?? 'text'},
      ${overrides.body === undefined ? `body-${id}` : overrides.body},
      ${uuidv7()},
      ${overrides.retracted === true ? sql`now()` : null},
      ${overrides.deleted === true ? sql`now()` : null}
    )
    returning seq`;
  const seq = rows[0]?.seq;
  if (seq === undefined) throw new Error(`message ${id} was not assigned a seq`);
  return Number(seq);
};

const setReadMark = async (conversationId: string, userId: string, seq: number): Promise<void> => {
  await sql`
    update chat.conversation_members set last_read_seq = ${seq}
     where conversation_id = ${conversationId} and user_id = ${userId}`;
};

const entryFor = (result: Awaited<ReturnType<typeof repository.listForUser>>, conversationId: string) =>
  result.ok ? result.value.find((e) => e.conversation.id === conversationId) : undefined;

describe('the conversation repository: listForUser', () => {
  it('lists only conversations the user currently belongs to', async () => {
    const userId = testUserId();
    const belongs = await createTestGroupConversation();
    const doesNotBelong = await createTestGroupConversation();
    await addTestMember(belongs.id, userId);
    await addTestMember(doesNotBelong.id, testUserId());

    const result = await repository.listForUser(userId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.value.map((entry) => entry.conversation.id);
    expect(ids).toContain(belongs.id);
    expect(ids).not.toContain(doesNotBelong.id);
  });

  it('excludes a conversation the user was removed from', async () => {
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await softDeleteTestMember(id, userId);

    const result = await repository.listForUser(userId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((entry) => entry.conversation.id)).not.toContain(id);
  });

  it('has no summary for a conversation nobody has spoken in', async () => {
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.lastMessage).toBeNull();
    expect(entry?.unreadCount).toBe(0);
  });

  it('summarises the newest live message, and counts what is unread', async () => {
    const userId = testUserId();
    const sender = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { senderId: sender, body: 'first' });
    await insertMessage(id, { senderId: sender, body: 'newest' });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.lastMessage?.body).toBe('newest');
    expect(entry?.lastMessage?.senderId).toBe(sender);
    expect(entry?.lastMessage?.kind.value).toBe('text');
    expect(entry?.lastMessage?.retracted).toBe(false);
    expect(entry?.lastMessage?.createdAt).toBeInstanceOf(Date);
    expect(entry?.unreadCount).toBe(2);
  });

  it("does not count the caller's own messages, however far behind their read mark is", async () => {
    // Nothing advances a sender's `last_read_seq` when they send, and release
    // #5's whole point was to keep work off the send path (FR-4.4) rather than
    // add a write there — so the exclusion lives in the count.
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { senderId: userId, body: 'mine, and never read by me' });
    await insertMessage(id, { senderId: userId, body: 'also mine, and the newest' });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.unreadCount).toBe(0);
    // The preview is the other half of the rule: the row still shows the last
    // thing anyone said, including the caller — that is what `You: ` renders from.
    expect(entry?.lastMessage?.body).toBe('also mine, and the newest');
    expect(entry?.lastMessage?.senderId).toBe(userId);
  });

  it('counts only what somebody else sent', async () => {
    const userId = testUserId();
    const other = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { senderId: other });
    await insertMessage(id, { senderId: userId });
    await insertMessage(id, { senderId: other });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.unreadCount).toBe(2);
  });

  it('counts nothing once the read mark has caught up', async () => {
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id);
    const newest = await insertMessage(id);
    await setReadMark(id, userId, newest);

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.unreadCount).toBe(0);
    // Read is not gone: the preview still shows the last thing anyone said.
    expect(entry?.lastMessage).not.toBeNull();
  });

  it('never previews or counts below joinedAtSeq — strictly greater, like historyBefore', async () => {
    // FR-2.3. `joinedAtSeq` is the seq of whatever was newest when the member
    // joined, and that message was sent BEFORE they joined — so a member whose
    // `joinedAtSeq` is that message's own seq must not see it. `>=` here is the
    // bug #56 describes on the other side of this repository.
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await insertMessage(id, { body: 'said before they joined' });
    const joinedAtSeq = await insertMessage(id, { body: 'the message they joined on' });
    await addTestMember(id, userId, { joinedAtSeq });

    const before = entryFor(await repository.listForUser(userId), id);
    expect(before?.lastMessage).toBeNull();
    expect(before?.unreadCount).toBe(0);

    await insertMessage(id, { body: 'said after they joined' });

    const after = entryFor(await repository.listForUser(userId), id);
    expect(after?.lastMessage?.body).toBe('said after they joined');
    expect(after?.unreadCount).toBe(1);
  });

  it('does not preview or count a soft-deleted message', async () => {
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { body: 'still here' });
    await insertMessage(id, { body: 'gone', deleted: true });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.lastMessage?.body).toBe('still here');
    expect(entry?.unreadCount).toBe(1);
  });

  it('does not let a retracted message leak its body', async () => {
    // FR-5.6, FR-7.2: a retracted message keeps its seq and its place, so it is
    // still the newest thing — but its words must not leave the database.
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { body: 'the secret', retracted: true });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.lastMessage?.retracted).toBe(true);
    expect(entry?.lastMessage?.body).toBe('');
  });

  it('summarises a media message with its kind and an empty body', async () => {
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { kind: 'image', body: null });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.lastMessage?.kind.value).toBe('image');
    expect(entry?.lastMessage?.body).toBe('');
  });

  it('puts the most recently spoken-in conversation first, and the silent one last', async () => {
    const userId = testUserId();
    const quiet = await createTestGroupConversation();
    const older = await createTestGroupConversation();
    const newer = await createTestGroupConversation();
    for (const conversation of [quiet, older, newer]) await addTestMember(conversation.id, userId);

    await insertMessage(older.id);
    // `created_at` defaults to now() and these run in the same millisecond on a
    // fast machine, so the older conversation is pushed explicitly into the past.
    await sql`update chat.messages set created_at = now() - interval '1 hour' where conversation_id = ${older.id}`;
    await insertMessage(newer.id);

    const result = await repository.listForUser(userId);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ordered = result.value
      .map((entry) => entry.conversation.id)
      .filter((id) => id === quiet.id || id === older.id || id === newer.id);
    expect(ordered).toEqual([newer.id, older.id, quiet.id]);
  });

  it('gives two members of one group different answers', async () => {
    // The whole reason this cannot be a column on the conversation.
    const early = testUserId();
    const late = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, early);
    await insertMessage(id, { body: 'before the second member joined' });
    const joinedAtSeq = await insertMessage(id, { body: 'also before' });
    await addTestMember(id, late, { joinedAtSeq });
    await insertMessage(id, { body: 'after' });

    expect(entryFor(await repository.listForUser(early), id)?.unreadCount).toBe(3);
    expect(entryFor(await repository.listForUser(late), id)?.unreadCount).toBe(1);
  });

  it('reads the whole list in one round trip, whatever its length', async () => {
    // The requirement this ticket exists for: not N+1. `pg_stat_statements` is
    // not guaranteed to be installed, so this counts what postgres.js is asked
    // to run, which is what "one statement" means from this side of the wire.
    const userId = testUserId();
    for (let i = 0; i < 4; i += 1) {
      const { id } = await createTestGroupConversation();
      await addTestMember(id, userId);
      await insertMessage(id);
    }

    let queries = 0;
    const counting = new Proxy(db, {
      get(target, property, receiver) {
        if (property === 'execute') {
          return (...args: unknown[]) => {
            queries += 1;
            return (target.execute as (...a: unknown[]) => unknown)(...args);
          };
        }
        return Reflect.get(target, property, receiver) as unknown;
      },
    });

    const result = await createConversationRepository(counting).listForUser(userId);

    expect(result.ok).toBe(true);
    expect(result.ok && result.value.length).toBeGreaterThanOrEqual(4);
    expect(queries).toBe(1);
  });
});
