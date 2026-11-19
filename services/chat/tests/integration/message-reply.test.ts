import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createConversationBrowser } from '@chat/adapters/outbound/store/conversation-browser.js';
import { createEventEnricher } from '@chat/adapters/outbound/store/event-enricher.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createSyncReader } from '@chat/adapters/outbound/store/sync-reader.js';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import {
  addTestMember,
  createTestGroupConversation,
  createTestMessage,
  createTestProfile,
  db,
  sql,
  testUserId,
} from './support.js';

const repository = createMessageRepository(db);
const text = { value: 'text' } as const;

/** A reply written through the repository, returning the stored message. */
const reply = async (conversationId: string, senderId: string, replyToId: string | null, body = 'answer') => {
  const sent = await repository.send(
    conversationId,
    senderId,
    text,
    body,
    uuidv7(),
    new Date(),
    null,
    replyToId,
  );
  if (!sent.ok) throw new Error(`send failed: ${sent.error.message}`);
  return sent.value;
};

describe('reply to a message (FR-5.7)', () => {
  it('stores reply_to_id and reads back a compact preview of the original with its sender name', async () => {
    const author = await createTestProfile({ displayName: 'An' });
    const conversation = await createTestGroupConversation();
    const original = await createTestMessage(conversation.id, { senderId: author.id, body: 'x'.repeat(300) });

    const sent = await reply(conversation.id, testUserId(), original.id);

    expect(sent.replyTo?.messageId).toBe(original.id);
    expect(sent.replyTo?.original).toEqual({
      seq: original.seq,
      senderId: author.id,
      senderDisplayName: 'An',
      kind: 'text',
      preview: 'x'.repeat(140),
      retracted: false,
    });
    const rows = await sql<
      { reply_to_id: string }[]
    >`select reply_to_id from chat.messages where id = ${sent.id}`;
    expect(rows[0]?.reply_to_id).toBe(original.id);
  });

  it('a plain message has no replyTo, and the DTO omits it', async () => {
    const conversation = await createTestGroupConversation();
    const plain = await reply(conversation.id, testUserId(), null);
    expect(plain.replyTo).toBeUndefined();
    expect(toMessageDto(plain)).not.toHaveProperty('replyTo');
  });

  it('history carries the preview and blanks it once the original is retracted — and a media original has none', async () => {
    const conversation = await createTestGroupConversation();
    const reader = testUserId();
    const original = await createTestMessage(conversation.id, { body: 'secret words' });
    const image = await createTestMessage(conversation.id);
    await sql`update chat.messages set kind = 'image', body = '' where id = ${image.id}`;
    const toText = await reply(conversation.id, reader, original.id);
    const toImage = await reply(conversation.id, reader, image.id);
    await sql`update chat.messages set retracted_at = now(), retracted_by = ${testUserId()} where id = ${original.id}`;

    const page = await repository.historyBefore(conversation.id, null, 0, 10);

    if (!page.ok) throw new Error('expected ok');
    const byId = new Map(page.value.map((m) => [m.id, m]));
    expect(byId.get(toText.id)?.replyTo?.original).toMatchObject({ retracted: true, preview: '' });
    expect(JSON.stringify(byId.get(toText.id))).not.toContain('secret words');
    expect(byId.get(toImage.id)?.replyTo?.original).toMatchObject({ kind: 'image', preview: '' });
  });

  it('FR-5.14: quoting a voice message carries its length; a retracted one carries none', async () => {
    const conversation = await createTestGroupConversation();
    const voice = await createTestMessage(conversation.id);
    await sql`update chat.messages set kind = 'audio', body = '', media_key = 'uploads/u/v', media_meta = ${JSON.stringify({ contentType: 'audio/webm', sizeBytes: 1, durationMs: 34_000 })}::jsonb where id = ${voice.id}`;
    const sent = await reply(conversation.id, testUserId(), voice.id);
    expect(sent.replyTo?.original).toMatchObject({ kind: 'audio', preview: '', durationMs: 34_000 });

    await sql`update chat.messages set retracted_at = now(), retracted_by = ${testUserId()} where id = ${voice.id}`;
    const page = await repository.historyBefore(conversation.id, null, 0, 10);
    if (!page.ok) throw new Error('expected ok');
    const original = page.value.find((m) => m.id === sent.id)?.replyTo?.original;
    expect(original).toMatchObject({ kind: 'audio', retracted: true });
    expect(original).not.toHaveProperty('durationMs');
  });

  it('never shows a pre-join original through a quote: the pointer stays, the original is null (FR-2.3)', async () => {
    const conversation = await createTestGroupConversation();
    const original = await createTestMessage(conversation.id, { body: 'before you came' });
    const sent = await reply(conversation.id, testUserId(), original.id);

    // A reader whose joinedAtSeq is the original's own seq: the original is at or below it.
    const page = await repository.historyBefore(conversation.id, null, original.seq, 10);

    if (!page.ok) throw new Error('expected ok');
    const seen = page.value.find((m) => m.id === sent.id);
    expect(seen?.replyTo).toEqual({ messageId: original.id, original: null });
  });

  it('does not resolve an original that lives in another conversation, nor a soft-deleted one', async () => {
    const here = await createTestGroupConversation();
    const there = await createTestGroupConversation();
    const foreign = await createTestMessage(there.id);
    const gone = await createTestMessage(here.id);
    // The use case refuses these; this proves the read is safe even if a row got in some other way.
    const crossed = await reply(here.id, testUserId(), foreign.id);
    const deleted = await reply(here.id, testUserId(), gone.id);
    await sql`update chat.messages set deleted_at = now() where id = ${gone.id}`;

    expect(crossed.replyTo?.original).toBeNull();
    const page = await repository.historyBefore(here.id, null, 0, 10);
    if (!page.ok) throw new Error('expected ok');
    expect(page.value.find((m) => m.id === deleted.id)?.replyTo?.original).toBeNull();
  });

  it('/sync resolves the preview per reader, against that reader’s own joinedAtSeq', async () => {
    const conversation = await createTestGroupConversation();
    const early = testUserId();
    const late = testUserId();
    // The database sets joined_at_seq to the head at insert (a trigger), so order is what matters.
    await addTestMember(conversation.id, early);
    const original = await createTestMessage(conversation.id, { body: 'old line' });
    await addTestMember(conversation.id, late); // joins after the original, before the reply
    const sent = await reply(conversation.id, early, original.id);

    const sync = createSyncReader(db);
    const forEarly = await sync.messagesSince(early, original.seq - 1, 100);
    const forLate = await sync.messagesSince(late, original.seq - 1, 100);

    if (!forEarly.ok || !forLate.ok) throw new Error('expected ok');
    expect(forEarly.value.find((e) => e.message.id === sent.id)?.message.replyTo?.original?.preview).toBe(
      'old line',
    );
    expect(forLate.value.find((e) => e.message.id === sent.id)?.message.replyTo?.original).toBeNull();
  });

  it('search results carry the preview too', async () => {
    const conversation = await createTestGroupConversation();
    const original = await createTestMessage(conversation.id, { body: 'anchor' });
    await reply(conversation.id, testUserId(), original.id, 'zebrafish');

    const browser = createConversationBrowser(db);
    const found = await browser.searchBefore(conversation.id, ['zebrafish'], null, 0, 10);

    if (!found.ok) throw new Error('expected ok');
    expect(found.value[0]?.replyTo?.original?.preview).toBe('anchor');
  });

  it('the MessageSent event DTO carries the quote, but drops it for a member who joined after the original', async () => {
    const conversation = await createTestGroupConversation();
    const member = testUserId();
    await addTestMember(conversation.id, member);
    const original = await createTestMessage(conversation.id, { body: 'quoted' });
    const sent = await reply(conversation.id, member, original.id);
    const enrich = createEventEnricher(db);
    const event = {
      type: 'MessageSent' as const,
      eventId: uuidv7(),
      occurredAt: new Date().toISOString(),
      messageId: sent.id,
      conversationId: conversation.id,
      senderId: member,
      kind: 'text' as const,
      preview: 'answer',
    };

    const everyoneSaw = await enrich(event);
    if (!everyoneSaw.ok || everyoneSaw.value.type !== 'MessageSent') throw new Error('expected ok');
    expect(everyoneSaw.value.message?.replyTo?.original?.preview).toBe('quoted');

    await addTestMember(conversation.id, testUserId()); // joins after the original
    const someoneLater = await enrich(event);
    if (!someoneLater.ok || someoneLater.value.type !== 'MessageSent') throw new Error('expected ok');
    expect(someoneLater.value.message?.replyTo).toEqual({ messageId: original.id, original: null });
  });
});
