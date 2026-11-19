import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createConversationRepository } from '@chat/adapters/outbound/store/conversation-repository.js';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  db,
  sql,
  testUserId,
} from './support.js';

/**
 * FR-5.12 (edit) and FR-5.13 (@mentions) against real Postgres: the statements
 * and the `bump_message_changed_seq` trigger (migration 20261118120000) are
 * what the unit tests' fakes cannot prove.
 */
const messages = createMessageRepository(db);
const conversations = createConversationRepository(db);
const sync = createSyncReader(db);

const TEXT = { value: 'text' } as const;

describe('the message repository: edit (FR-5.12)', () => {
  it('replaces the body, stamps edited_at, and keeps id and seq', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'meet at 7', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');
    const when = new Date('2026-11-18T10:02:00.000Z');

    const edited = await messages.edit(sent.value.id, 'meet at 8', [], when);

    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.value.body).toBe('meet at 8');
    expect(edited.value.editedAt).toEqual(when);
    expect(edited.value.id).toBe(sent.value.id);
    expect(edited.value.seq).toBe(sent.value.seq);
    expect(edited.value.mentions).toBeUndefined();
  });

  it('a message that was never edited has no editedAt', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'plain', uuidv7(), new Date());
    expect(sent.ok && sent.value.editedAt).toBeFalsy();
  });

  it('does not touch a retracted message, and answers the row as it stands', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'regret', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');
    await sql`update chat.messages set retracted_at = now() where id = ${sent.value.id}`;

    const edited = await messages.edit(sent.value.id, 'resurrected', [], new Date());

    expect(edited.ok).toBe(true);
    if (!edited.ok) return;
    expect(edited.value.retractedAt).not.toBeNull();
    expect(edited.value.editedAt).toBeUndefined();
    const [row] = await sql`select body from chat.messages where id = ${sent.value.id}`;
    expect(row?.['body']).toBe('regret');
  });

  it('does not touch a soft-deleted message', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'gone', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');
    await sql`update chat.messages set deleted_at = now() where id = ${sent.value.id}`;

    await messages.edit(sent.value.id, 'back', [], new Date());

    const [row] = await sql`select body, edited_at from chat.messages where id = ${sent.value.id}`;
    expect(row?.['body']).toBe('gone');
    expect(row?.['edited_at']).toBeNull();
  });

  it('answers NotFound for an id that is not there', async () => {
    const edited = await messages.edit(uuidv7(), 'x', [], new Date());
    expect(edited.ok).toBe(false);
  });
});

describe('the message repository: mentions (FR-5.13)', () => {
  const mentions = [
    { userId: uuidv7(), start: 3, length: 3 },
    { userId: uuidv7(), start: 11, length: 5 },
  ];
  const body = 'hi @An and @Bình!';

  it('stores the mentions with the message and reads them back in order', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(
      convo.id,
      testUserId(),
      TEXT,
      body,
      uuidv7(),
      new Date(),
      null,
      null,
      null,
      mentions,
    );
    if (!sent.ok) throw new Error('setup');
    expect(sent.value.mentions).toEqual(mentions);

    const found = await messages.findById(sent.value.id);
    expect(found.ok && found.value.mentions).toEqual(mentions);
  });

  it('stores nothing, not an empty array, for a message that mentions nobody', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'plain', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');

    const [row] = await sql`select mentions from chat.messages where id = ${sent.value.id}`;

    expect(row?.['mentions']).toBeNull();
  });

  it('an edit replaces the mentions whole, and an empty list clears them', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'hi', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');

    const withMention = await messages.edit(sent.value.id, body, mentions, new Date());
    expect(withMention.ok && withMention.value.mentions).toEqual(mentions);

    const cleared = await messages.edit(sent.value.id, 'hi again', [], new Date());
    expect(cleared.ok && cleared.value.mentions).toBeUndefined();
    const [row] = await sql`select mentions from chat.messages where id = ${sent.value.id}`;
    expect(row?.['mentions']).toBeNull();
  });
});

describe('sync: an edit reaches an offline client (FR-5.12, FR-9.3)', () => {
  it('returns the edited message again, whole, with a cursor past every seq', async () => {
    const userId = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, userId);
    const old = await createTestMessage(convo.id, { body: 'old text' });
    const mark = await createTestMessage(convo.id);

    const edited = await messages.edit(old.id, 'new text', [], new Date());
    expect(edited.ok).toBe(true);
    const result = await sync.messagesSince(userId, mark.seq, 100);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.map((entry) => entry.message.id)).toEqual([old.id]);
    expect(result.value[0]?.message.body).toBe('new text');
    expect(result.value[0]?.message.editedAt).toBeInstanceOf(Date);
    expect(result.value[0]?.syncSeq).toBeGreaterThan(mark.seq);
  });

  it('a mentions-only change moves the cursor too, so the highlight reaches offline clients', async () => {
    const userId = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, userId);
    const old = await createTestMessage(convo.id, { body: 'hi @An' });
    const mark = await createTestMessage(convo.id);

    // Same text, different mentions: the trigger must still bump changed_seq.
    await sql`update chat.messages set mentions = ${JSON.stringify([
      { userId: uuidv7(), start: 3, length: 3 },
    ])}::jsonb where id = ${old.id}`;
    const result = await sync.messagesSince(userId, mark.seq, 100);

    expect(result.ok && result.value.map((entry) => entry.message.id)).toEqual([old.id]);
  });

  it('an edit does not create a message: the head seq is unchanged', async () => {
    const convo = await createTestGroupConversation();
    const sent = await messages.send(convo.id, testUserId(), TEXT, 'one', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');
    await messages.edit(sent.value.id, 'two', [], new Date());

    const [counted] = await sql`
      select count(*)::int as n, max(seq)::int as head from chat.messages where conversation_id = ${convo.id}`;

    expect(counted?.['n']).toBe(1);
    expect(counted?.['head']).toBe(sent.value.seq);
  });
});

describe('replies quote the edited text (FR-5.12, FR-5.7)', () => {
  it('a reply read after an edit quotes the new text — the preview is resolved at read time, never stored', async () => {
    const convo = await createTestGroupConversation();
    const author = testUserId();
    const original = await messages.send(convo.id, author, TEXT, 'meet at 7', uuidv7(), new Date());
    if (!original.ok) throw new Error('setup');
    const reply = await messages.send(
      convo.id,
      testUserId(),
      TEXT,
      'ok',
      uuidv7(),
      new Date(),
      null,
      original.value.id,
    );
    if (!reply.ok) throw new Error('setup');
    expect(reply.value.replyTo?.original?.preview).toBe('meet at 7');

    await messages.edit(original.value.id, 'meet at 8', [], new Date());
    const reread = await messages.findById(reply.value.id);

    expect(reread.ok && reread.value.replyTo?.original?.preview).toBe('meet at 8');
  });
});

describe('the conversation list: the @ marker (FR-5.13)', () => {
  const mention = (userId: string) => JSON.stringify([{ userId, start: 0, length: 3 }]);

  const insertMentioning = async (
    conversationId: string,
    mentioned: string,
    overrides: { senderId?: string; retracted?: boolean } = {},
  ): Promise<number> => {
    const rows = await sql<{ seq: string }[]>`
      insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id, mentions, retracted_at)
      values (${uuidv7()}, ${conversationId}, ${overrides.senderId ?? testUserId()}, 'text', '@me hi',
              ${uuidv7()}, ${mention(mentioned)}::jsonb, ${overrides.retracted === true ? sql`now()` : null})
      returning seq`;
    return Number(rows[0]?.seq);
  };

  const entryFor = async (userId: string, conversationId: string) => {
    const result = await conversations.listForUser(userId);
    return result.ok ? result.value.find((entry) => entry.conversation.id === conversationId) : undefined;
  };

  it('is set when an unread message mentions the caller, and not for someone else', async () => {
    const me = testUserId();
    const other = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, me);
    await addTestMember(convo.id, other);
    await insertMentioning(convo.id, me);

    expect((await entryFor(me, convo.id))?.hasUnreadMention).toBe(true);
    expect((await entryFor(other, convo.id))?.hasUnreadMention).toBe(false);
  });

  it('clears when the caller reads past the message, with nothing to reset', async () => {
    const me = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, me);
    const seq = await insertMentioning(convo.id, me);

    await sql`
      update chat.conversation_members set last_read_seq = ${seq}
       where conversation_id = ${convo.id} and user_id = ${me}`;

    expect((await entryFor(me, convo.id))?.hasUnreadMention).toBe(false);
  });

  it('does not count a retracted message, or the caller’s own', async () => {
    const me = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, me);
    await insertMentioning(convo.id, me, { retracted: true });
    await insertMentioning(convo.id, me, { senderId: me });

    expect((await entryFor(me, convo.id))?.hasUnreadMention).toBe(false);
  });

  it('does not reach back before the caller joined', async () => {
    const me = testUserId();
    const convo = await createTestGroupConversation();
    const before = await insertMentioning(convo.id, me);
    await addTestMember(convo.id, me, { joinedAtSeq: before });

    expect((await entryFor(me, convo.id))?.hasUnreadMention).toBe(false);
  });
});

describe('the event enricher: MessageEdited (FR-5.12)', () => {
  it('carries the edited message and the current members, as MessageSent does', async () => {
    const sender = testUserId();
    const member = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, sender);
    await addTestMember(convo.id, member);
    const sent = await messages.send(convo.id, sender, TEXT, 'v1', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');
    await messages.edit(sent.value.id, 'v2', [], new Date());

    const enriched = await createEventEnricher(db)({
      type: 'MessageEdited',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      messageId: sent.value.id,
      conversationId: convo.id,
      senderId: sender,
    });

    expect(enriched.ok).toBe(true);
    if (!enriched.ok) return;
    expect(enriched.value).toMatchObject({
      type: 'MessageEdited',
      message: { id: sent.value.id, body: 'v2', editedAt: expect.any(String) },
    });
    expect(enriched.value.type).toBe('MessageEdited');
    const memberIds = 'memberIds' in enriched.value ? (enriched.value.memberIds ?? []) : [];
    expect([...memberIds].sort()).toEqual([sender, member].sort());
  });
});

describe('the event enricher: MessageRetracted (BUG-009)', () => {
  it('carries the retracted message — retractedAt set, body withheld — and the current members', async () => {
    const sender = testUserId();
    const member = testUserId();
    const convo = await createTestGroupConversation();
    await addTestMember(convo.id, sender);
    await addTestMember(convo.id, member);
    const sent = await messages.send(convo.id, sender, TEXT, 'wrong chat', uuidv7(), new Date());
    if (!sent.ok) throw new Error('setup');
    await messages.retract(sent.value.id, sender, null, new Date());

    const enriched = await createEventEnricher(db)({
      type: 'MessageRetracted',
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      messageId: sent.value.id,
      conversationId: convo.id,
      seq: sent.value.seq,
      retractedBy: sender,
    });

    expect(enriched.ok).toBe(true);
    if (!enriched.ok) return;
    expect(enriched.value).toMatchObject({
      type: 'MessageRetracted',
      message: { id: sent.value.id, body: '', retractedAt: expect.any(String) },
    });
    const memberIds = 'memberIds' in enriched.value ? (enriched.value.memberIds ?? []) : [];
    expect([...memberIds].sort()).toEqual([sender, member].sort());
  });
});
