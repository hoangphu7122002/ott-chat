import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import { createTestGroupConversation, db, sql, testUserId } from './support.js';

const repository = createMessageRepository(db);

const countRows = async (conversationId: string, clientMsgId: string): Promise<number> => {
  const rows = await sql<{ count: string }[]>`
    select count(*)::text as count from chat.messages
     where conversation_id = ${conversationId} and client_msg_id = ${clientMsgId}`;
  return Number(rows[0]?.count ?? '0');
};

describe('the message repository: send + historyBefore', () => {
  it('sends a message and finds it in history', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const clientMsgId = uuidv7();

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'hello',
      clientMsgId,
      new Date(),
    );
    const history = await repository.historyBefore(conversationId, null, 0, 10);

    expect(sent.ok).toBe(true);
    expect(history.ok).toBe(true);
    if (!sent.ok || !history.ok) return;
    expect(sent.value.conversationId).toBe(conversationId);
    expect(sent.value.senderId).toBe(senderId);
    expect(sent.value.body).toBe('hello');
    expect(sent.value.clientMsgId).toBe(clientMsgId);
    expect(typeof sent.value.seq).toBe('number');
    expect(history.value.map((m) => m.id)).toContain(sent.value.id);
  });
});

describe('the message repository: send is idempotent (FR-3.8)', () => {
  it('a resend with the same (conversationId, clientMsgId) returns the same seq and creates one row', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const clientMsgId = uuidv7();

    const first = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'hello',
      clientMsgId,
      new Date(),
    );
    const second = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'hello (retry)',
      clientMsgId,
      new Date(),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.id).toBe(first.value.id);
    expect(second.value.seq).toBe(first.value.seq);
    expect(second.value.body).toBe(first.value.body);
    expect(await countRows(conversationId, clientMsgId)).toBe(1);
  });

  it('a resend with a different clientMsgId is a distinct message', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();

    const first = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'a',
      uuidv7(),
      new Date(),
    );
    const second = await repository.send(
      conversationId,
      senderId,
      { value: 'text' },
      'b',
      uuidv7(),
      new Date(),
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.seq).not.toBe(first.value.seq);
  });
});

describe('the message repository: historyBefore', () => {
  const send = (conversationId: string, body: string) =>
    repository.send(conversationId, testUserId(), { value: 'text' }, body, uuidv7(), new Date());

  it('never returns a message with seq at or below joinedAtSeq', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const before = await send(conversationId, 'before-join');
    expect(before.ok).toBe(true);
    if (!before.ok) return;
    const after = await send(conversationId, 'after-join');
    expect(after.ok).toBe(true);
    if (!after.ok) return;

    const result = await repository.historyBefore(conversationId, null, before.value.seq, 10);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const ids = result.value.map((m) => m.id);
    expect(ids).toContain(after.value.id);
    expect(ids).not.toContain(before.value.id);
  });

  /**
   * #56, release #7. The bug this pins: `seq` is `generated always as
   * identity` — one counter for the **whole table**, not one per
   * conversation. `add-member` used to set `joinedAtSeq = head + 1`, betting
   * that the next message *in this conversation* would be the next `seq` in
   * the system. It is, exactly when no other conversation sends anything in
   * between — which is why this hid the first message after a join on a quiet
   * system and behaved on a busy one.
   *
   * The invariant that does not depend on that bet: `joinedAtSeq` is the head
   * **at the moment of joining**, and the filter is strictly greater. Then
   * whatever `seq` the next message gets — `head + 1` or `head + 40` — it is
   * above the mark, and every message sent before the join is at or below it.
   */
  it('#56: the first message after a join is visible, whatever seq it lands on', async () => {
    const { id: conversationId } = await createTestGroupConversation();

    const before = await send(conversationId, 'before-join');
    expect(before.ok).toBe(true);
    if (!before.ok) return;

    const next = await send(conversationId, 'first-after-join');
    expect(next.ok).toBe(true);
    if (!next.ok) return;

    // The join scenario: the mark is the head at the moment of joining, which
    // is what `add-member` now writes. The message sent straight after must be
    // readable, and everything before it must not.
    const joined = await repository.historyBefore(conversationId, null, before.value.seq, 10);
    expect(joined.ok).toBe(true);
    if (!joined.ok) return;
    const ids = joined.value.map((m) => m.id);
    expect(ids).toContain(next.value.id);
    expect(ids).not.toContain(before.value.id);

    // The boundary itself, pinned without depending on how seqs fall: a
    // message sitting at exactly `mark + 1` is above the mark and visible.
    // `add-member` used to write `head + 1`, which put the mark *on* this
    // message and hid it — but only when no other conversation had taken a
    // seq in between, which is why it survived four releases. Deriving the
    // mark from the message makes the case deterministic; asserting
    // `next.seq === before.seq + 1` would not be, because every integration
    // file shares one database and one `seq` counter.
    const atBoundary = await repository.historyBefore(conversationId, null, next.value.seq - 1, 10);
    expect(atBoundary.ok).toBe(true);
    if (!atBoundary.ok) return;
    expect(atBoundary.value.map((m) => m.id)).toContain(next.value.id);

    // And the mark set *on* a message still hides that message — the strictness
    // the port's contract promises.
    const onIt = await repository.historyBefore(conversationId, null, next.value.seq, 10);
    expect(onIt.ok).toBe(true);
    if (!onIt.ok) return;
    expect(onIt.value.map((m) => m.id)).not.toContain(next.value.id);
  });

  it('reads backwards from the cursor, newest first, never using OFFSET semantics that would skip a delete', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sent = [];
    for (const body of ['one', 'two', 'three', 'four']) {
      const result = await send(conversationId, body);
      expect(result.ok).toBe(true);
      if (result.ok) sent.push(result.value);
    }

    const firstPage = await repository.historyBefore(conversationId, null, 0, 2);
    expect(firstPage.ok).toBe(true);
    if (!firstPage.ok) return;
    expect(firstPage.value.map((m) => m.body)).toEqual(['four', 'three']);

    const cursor = firstPage.value[firstPage.value.length - 1]!.seq;
    const secondPage = await repository.historyBefore(conversationId, cursor, 0, 2);
    expect(secondPage.ok).toBe(true);
    if (!secondPage.ok) return;
    expect(secondPage.value.map((m) => m.body)).toEqual(['two', 'one']);
  });

  it('excludes a soft-deleted message', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const result = await send(conversationId, 'retracted');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    await sql`update chat.messages set deleted_at = now() where id = ${result.value.id}`;

    const history = await repository.historyBefore(conversationId, null, 0, 10);

    expect(history.ok).toBe(true);
    if (!history.ok) return;
    expect(history.value.map((m) => m.id)).not.toContain(result.value.id);
  });
});

describe('the message repository: attachment (release #6, FR-5.2…FR-5.4)', () => {
  it('round-trips an attachment through real Postgres, in send and in historyBefore', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'image' },
      '',
      uuidv7(),
      new Date(),
      {
        key: `uploads/${senderId}/photo.png`,
        contentType: 'image/png',
        sizeBytes: 12_345,
        filename: 'photo.png',
      },
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.value.attachment).toEqual({
      key: `uploads/${senderId}/photo.png`,
      contentType: 'image/png',
      sizeBytes: 12_345,
      filename: 'photo.png',
    });
    expect(sent.value.body).toBe('');

    const history = await repository.historyBefore(conversationId, null, 0, 10);
    expect(history.ok).toBe(true);
    if (!history.ok) return;
    const historyRow = history.value.find((m) => m.id === sent.value.id);
    expect(historyRow?.attachment).toEqual(sent.value.attachment);
  });

  it('a video attachment round-trips its optional durationMs and posterKey too', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'video' },
      '',
      uuidv7(),
      new Date(),
      {
        key: `uploads/${senderId}/clip.mp4`,
        contentType: 'video/mp4',
        sizeBytes: 999_000,
        durationMs: 15_000,
        posterKey: `uploads/${senderId}/clip-poster.jpg`,
      },
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.value.attachment).toEqual({
      key: `uploads/${senderId}/clip.mp4`,
      contentType: 'video/mp4',
      sizeBytes: 999_000,
      durationMs: 15_000,
      posterKey: `uploads/${senderId}/clip-poster.jpg`,
    });
  });

  it('a text message has no attachment — media_key/media_meta stay null', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sent = await repository.send(
      conversationId,
      testUserId(),
      { value: 'text' },
      'hello',
      uuidv7(),
      new Date(),
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.value.attachment ?? null).toBe(null);

    const rows = await sql<{ media_key: string | null; media_meta: unknown }[]>`
      select media_key, media_meta from chat.messages where id = ${sent.value.id}`;
    expect(rows[0]?.media_key ?? null).toBe(null);
    expect(rows[0]?.media_meta ?? null).toBe(null);
  });

  it('a resend with the same clientMsgId keeps the original attachment, even if the retry claims a different one', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const clientMsgId = uuidv7();

    const first = await repository.send(
      conversationId,
      senderId,
      { value: 'image' },
      '',
      clientMsgId,
      new Date(),
      {
        key: `uploads/${senderId}/first.png`,
        contentType: 'image/png',
        sizeBytes: 111,
      },
    );
    const second = await repository.send(
      conversationId,
      senderId,
      { value: 'image' },
      '',
      clientMsgId,
      new Date(),
      {
        key: `uploads/${senderId}/second.png`,
        contentType: 'image/png',
        sizeBytes: 222,
      },
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.value.id).toBe(first.value.id);
    expect(second.value.attachment).toEqual(first.value.attachment);
  });

  it(
    'a media message read back through the same path a client uses (store → toMessageDto) ' +
      'still carries its attachment — the seam #52 found, not just the store',
    async () => {
      const { id: conversationId } = await createTestGroupConversation();
      const senderId = testUserId();

      const sent = await repository.send(
        conversationId,
        senderId,
        { value: 'image' },
        '',
        uuidv7(),
        new Date(),
        {
          key: `uploads/${senderId}/wire.png`,
          contentType: 'image/png',
          sizeBytes: 5_555,
          filename: 'wire.png',
        },
      );
      expect(sent.ok).toBe(true);
      if (!sent.ok) return;

      const history = await repository.historyBefore(conversationId, null, 0, 10);
      expect(history.ok).toBe(true);
      if (!history.ok) return;
      const stored = history.value.find((m) => m.id === sent.value.id);
      expect(stored).toBeDefined();
      if (stored === undefined) return;

      const dto = toMessageDto(stored);
      expect(dto.media).toEqual({
        key: `uploads/${senderId}/wire.png`,
        contentType: 'image/png',
        sizeBytes: 5_555,
        filename: 'wire.png',
      });
    },
  );
});

describe('the message repository: mediaBelongsToConversation (release #6, R6 T6)', () => {
  it('is true for a key a live message in this conversation carries', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const key = `uploads/${senderId}/photo.png`;

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'image' },
      '',
      uuidv7(),
      new Date(),
      {
        key,
        contentType: 'image/png',
        sizeBytes: 1,
      },
    );
    expect(sent.ok).toBe(true);

    const result = await repository.mediaBelongsToConversation(conversationId, key, 0);
    expect(result).toEqual({ ok: true, value: true });
  });

  it('is false for a key that belongs to a message in a different conversation', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const { id: otherConversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const key = `uploads/${senderId}/photo.png`;

    const sent = await repository.send(
      otherConversationId,
      senderId,
      { value: 'image' },
      '',
      uuidv7(),
      new Date(),
      { key, contentType: 'image/png', sizeBytes: 1 },
    );
    expect(sent.ok).toBe(true);

    const result = await repository.mediaBelongsToConversation(conversationId, key, 0);
    expect(result).toEqual({ ok: true, value: false });
  });

  it('is false for a key nothing anywhere carries', async () => {
    const { id: conversationId } = await createTestGroupConversation();

    const result = await repository.mediaBelongsToConversation(
      conversationId,
      'uploads/nobody/never-uploaded.png',
      0,
    );
    expect(result).toEqual({ ok: true, value: false });
  });

  it('is false for a message sent BEFORE the caller joined (FR-2.3, the same cut-off historyBefore uses)', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const key = `uploads/${senderId}/photo.png`;

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'image' },
      '',
      uuidv7(),
      new Date(),
      { key, contentType: 'image/png', sizeBytes: 1 },
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;

    // Joined at this message's own seq: `historyBefore` is strictly greater, so
    // this message is not theirs to read — and the attachment on it is not
    // theirs to view either. Before this filter existed, a member who joined a
    // group could fetch every attachment ever posted in it while their own
    // history read correctly returned nothing.
    const asLateJoiner = await repository.mediaBelongsToConversation(conversationId, key, sent.value.seq);
    expect(asLateJoiner).toEqual({ ok: true, value: false });

    const asEarlierMember = await repository.mediaBelongsToConversation(
      conversationId,
      key,
      sent.value.seq - 1,
    );
    expect(asEarlierMember).toEqual({ ok: true, value: true });
  });

  it("is true for a video's poster key, which lives in media_meta and not media_key", async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const key = `uploads/${senderId}/clip.mp4`;
    const posterKey = `uploads/${senderId}/clip-poster.png`;

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'video' },
      '',
      uuidv7(),
      new Date(),
      { key, contentType: 'video/mp4', sizeBytes: 1, posterKey },
    );
    expect(sent.ok).toBe(true);

    // The client asks for the poster through the same route as the video, so
    // refusing it renders a <video> with no still — which is how FR-5.8 came
    // to look unimplemented while the poster was being uploaded correctly.
    expect(await repository.mediaBelongsToConversation(conversationId, posterKey, 0)).toEqual({
      ok: true,
      value: true,
    });
    expect(await repository.mediaBelongsToConversation(conversationId, key, 0)).toEqual({
      ok: true,
      value: true,
    });
  });

  it('is false once the carrying message is soft-deleted (AGENTS rule 7 — every query filters deleted_at)', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const key = `uploads/${senderId}/photo.png`;

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'image' },
      '',
      uuidv7(),
      new Date(),
      {
        key,
        contentType: 'image/png',
        sizeBytes: 1,
      },
    );
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    await sql`update chat.messages set deleted_at = now() where id = ${sent.value.id}`;

    const result = await repository.mediaBelongsToConversation(conversationId, key, 0);
    expect(result).toEqual({ ok: true, value: false });
  });
});
