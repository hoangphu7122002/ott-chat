import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import {
  addTestMember,
  createTestDirectConversation,
  createTestGroupConversation,
  createTestProfile,
  db,
  softDeleteTestConversation,
  softDeleteTestMember,
  softDeleteTestProfile,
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

  it('moves the owner role on the membership rows with it (FR-2.7)', async () => {
    const { id, ownerId } = await createTestGroupConversation();
    const newOwnerId = testUserId();
    const bystanderId = testUserId();
    await addTestMember(id, ownerId, { role: 'owner' });
    await addTestMember(id, newOwnerId);
    await addTestMember(id, bystanderId);

    await repository.transferOwnership(id, newOwnerId);
    const rows = await sql<{ user_id: string; role: string }[]>`
      select user_id, role from chat.conversation_members where conversation_id = ${id}`;

    const roleOf = (userId: string) => rows.find((r) => r.user_id === userId)?.role;
    expect(roleOf(newOwnerId)).toBe('owner');
    expect(roleOf(ownerId)).toBe('member');
    expect(roleOf(bystanderId)).toBe('member');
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

  it('does not count a retracted message, but still previews it', async () => {
    // Carried over from main's `unread-counter.test.ts` when the two unread
    // implementations were reconciled into this one statement. A retraction
    // keeps its `seq` and its place in history (FR-5.6), so the row still says
    // `Message retracted` — but a badge that sends the reader to look at a
    // marker its sender withdrew is noise, so FR-8.1 does not count it.
    const userId = testUserId();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { body: 'read me' });
    await insertMessage(id, { body: 'withdrawn', retracted: true });

    const entry = entryFor(await repository.listForUser(userId), id);

    expect(entry?.unreadCount).toBe(1);
    expect(entry?.lastMessage?.retracted).toBe(true);
  });

  it('names the sender by their current name — a rename shows at once (FR-1.3, D-102)', async () => {
    // Also carried over from main's deleted `user-directory.test.ts`. The name
    // is joined at read time and never snapshotted into `chat`, which is the
    // whole reason D-102 refused to denormalise it: a rename has to appear in
    // every conversation without anything being rewritten.
    const userId = testUserId();
    const sender = await createTestProfile({ displayName: 'Bình' });
    const { id } = await createTestGroupConversation();
    await addTestMember(id, userId);
    await insertMessage(id, { senderId: sender.id, body: 'chào' });

    expect(entryFor(await repository.listForUser(userId), id)?.lastMessage?.senderDisplayName).toBe('Bình');

    await sql`update identity.profiles set display_name = 'Bình Trần' where id = ${sender.id}`;

    expect(entryFor(await repository.listForUser(userId), id)?.lastMessage?.senderDisplayName).toBe(
      'Bình Trần',
    );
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

/**
 * T10 — the title of a direct conversation, and the name beside a group row's
 * preview. Both are resolved by the **same one statement** as the preview and
 * the unread count, with a join into `identity.profiles`: a service writes only
 * its own schema but may read and join across (AGENTS rule 6), and with no
 * foreign keys anywhere (D-104) a join needs none.
 *
 * `listForUser` is still exactly one `execute` — the test at the end of the
 * previous block is what holds that, and it counts calls rather than trusting
 * anything written here.
 */
describe('the conversation repository: listForUser resolves names', () => {
  it('names a direct conversation after the OTHER person, per caller', async () => {
    // The whole reason this cannot be a column: one row, two callers, two
    // different titles. A direct conversation "is named by whoever the other
    // person is" (GLOSSARY "Direct conversation").
    const an = await createTestProfile({ displayName: 'Nguyễn Hoàng An' });
    const binh = await createTestProfile({ displayName: 'Trần Thị Bình' });
    const { id } = await createTestDirectConversation();
    await addTestMember(id, an.id);
    await addTestMember(id, binh.id);

    const forAn = entryFor(await repository.listForUser(an.id), id);
    const forBinh = entryFor(await repository.listForUser(binh.id), id);

    expect(forAn?.directPeer).toEqual({ userId: binh.id, displayName: 'Trần Thị Bình', avatarUrl: null });
    expect(forBinh?.directPeer).toEqual({ userId: an.id, displayName: 'Nguyễn Hoàng An', avatarUrl: null });
  });

  it('carries the peer’s avatar URL with their name (D-122)', async () => {
    const an = await createTestProfile({ displayName: 'An' });
    const binh = await createTestProfile({ displayName: 'Bình' });
    const url = `https://cdn.test/avatars/users/${binh.id}/a.webp`;
    await sql`update identity.profiles set avatar_url = ${url} where id = ${binh.id}`;
    const { id } = await createTestDirectConversation();
    await addTestMember(id, an.id);
    await addTestMember(id, binh.id);

    expect(entryFor(await repository.listForUser(an.id), id)?.directPeer).toEqual({
      userId: binh.id,
      displayName: 'Bình',
      avatarUrl: url,
    });
    expect(entryFor(await repository.listForUser(binh.id), id)?.directPeer?.avatarUrl).toBeNull();
  });

  it('gives a group no peer — it has a name of its own', async () => {
    const member = await createTestProfile();
    const other = await createTestProfile();
    const { id } = await createTestGroupConversation();
    await addTestMember(id, member.id);
    await addTestMember(id, other.id);

    const entry = entryFor(await repository.listForUser(member.id), id);

    expect(entry?.directPeer).toBeNull();
  });

  it('still names a direct conversation whose peer has a SOFT-DELETED profile', async () => {
    // Nothing is ever hard-deleted so that a reference stays resolvable
    // (AGENTS rule 6, NFR-10). A conversation with a deleted account is still
    // a conversation with that person, and must not fall back to a UUID.
    const caller = await createTestProfile();
    const gone = await createTestProfile({ displayName: 'Lê Văn Cường' });
    const { id } = await createTestDirectConversation();
    await addTestMember(id, caller.id);
    await addTestMember(id, gone.id);

    await softDeleteTestProfile(gone.id);
    const entry = entryFor(await repository.listForUser(caller.id), id);

    expect(entry?.directPeer).toEqual({ userId: gone.id, displayName: 'Lê Văn Cường', avatarUrl: null });
  });

  it('still names a direct conversation whose peer LEFT it', async () => {
    const caller = await createTestProfile();
    const left = await createTestProfile({ displayName: 'Phạm Minh Dũng' });
    const { id } = await createTestDirectConversation();
    await addTestMember(id, caller.id);
    await addTestMember(id, left.id);

    await softDeleteTestMember(id, left.id);
    const entry = entryFor(await repository.listForUser(caller.id), id);

    expect(entry?.directPeer?.userId).toBe(left.id);
    expect(entry?.directPeer?.displayName).toBe('Phạm Minh Dũng');
  });

  it('reports a peer with no profile row as an id without a name', async () => {
    // No foreign key to `identity.profiles` (D-104). The peer is still the
    // peer, and the client decides what to draw for a name it does not have.
    const caller = await createTestProfile();
    const ghost = testUserId();
    const { id } = await createTestDirectConversation();
    await addTestMember(id, caller.id);
    await addTestMember(id, ghost);

    const entry = entryFor(await repository.listForUser(caller.id), id);

    expect(entry?.directPeer).toEqual({ userId: ghost, displayName: null, avatarUrl: null });
  });

  it('names the sender of the last message, so a group row is not just "You:"', async () => {
    const caller = await createTestProfile();
    const sender = await createTestProfile({ displayName: 'Võ Thị Em' });
    const { id } = await createTestGroupConversation();
    await addTestMember(id, caller.id);
    await addTestMember(id, sender.id);
    await insertMessage(id, { senderId: sender.id, body: 'đã gửi báo cáo' });

    const entry = entryFor(await repository.listForUser(caller.id), id);

    expect(entry?.lastMessage?.senderId).toBe(sender.id);
    expect(entry?.lastMessage?.senderDisplayName).toBe('Võ Thị Em');
  });

  it('keeps the sender name on a message whose sender has since left, and been deleted', async () => {
    // The messages a member sent stay when they leave (GLOSSARY "Member"), and
    // the soft delete is what keeps their name resolvable.
    const caller = await createTestProfile();
    const sender = await createTestProfile({ displayName: 'Đỗ Quang Huy' });
    const { id } = await createTestGroupConversation();
    await addTestMember(id, caller.id);
    await addTestMember(id, sender.id);
    await insertMessage(id, { senderId: sender.id, body: 'trước khi rời nhóm' });

    await softDeleteTestMember(id, sender.id);
    await softDeleteTestProfile(sender.id);
    const entry = entryFor(await repository.listForUser(caller.id), id);

    expect(entry?.lastMessage?.body).toBe('trước khi rời nhóm');
    expect(entry?.lastMessage?.senderDisplayName).toBe('Đỗ Quang Huy');
  });

  it('is still ONE statement with the names in it', async () => {
    // The same proxy as the round-trip test above, re-run over a list that
    // actually exercises all three laterals: a direct conversation with a named
    // peer and a group with a named sender. A join that had been "fixed" with a
    // second query per row would show up here as more than one `execute`.
    const caller = await createTestProfile();
    const peer = await createTestProfile({ displayName: 'Bùi Thị Giang' });
    const direct = await createTestDirectConversation();
    await addTestMember(direct.id, caller.id);
    await addTestMember(direct.id, peer.id);
    for (let i = 0; i < 3; i += 1) {
      const group = await createTestGroupConversation();
      await addTestMember(group.id, caller.id);
      await addTestMember(group.id, peer.id);
      await insertMessage(group.id, { senderId: peer.id });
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

    const result = await createConversationRepository(counting).listForUser(caller.id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(entryFor(result, direct.id)?.directPeer?.displayName).toBe('Bùi Thị Giang');
    expect(
      result.value.filter((e) => e.lastMessage?.senderDisplayName === 'Bùi Thị Giang').length,
    ).toBeGreaterThanOrEqual(3);
    expect(queries).toBe(1);
  });
});
