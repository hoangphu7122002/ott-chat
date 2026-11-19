import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { toMessageDto } from '@chat/adapters/translate/message-dto.js';
import { createMessageRepository } from '@chat/adapters/outbound/store/message-repository.js';
import type { Database } from '@ott/platform/postgres';
import {
  createTestGroupConversation,
  createTestMessage,
  createTestProfile,
  db,
  softDeleteTestProfile,
  sql,
  testUserId,
} from './support.js';

const repository = createMessageRepository(db);

/**
 * A `Database` that counts the statements an adapter actually issues (T13).
 *
 * `conversation-repository.test.ts` counts calls to `db.execute`, which is
 * right for `listForUser` — that one is raw SQL. This repository never calls
 * `execute`: it goes through drizzle's query builder, and every builder reads
 * `this.session` off the database object and asks it to prepare exactly one
 * statement per execution. So the session is the seam, and proxying it counts
 * the same thing one layer down.
 *
 * It is deliberately a *count*, not an assertion about SQL text: what must not
 * regress is the number of round trips to Postgres, and a join "fixed" with a
 * lookup per distinct sender would pass any text-matching check.
 */
const countingStatements = (target: Database, onStatement: () => void): Database =>
  new Proxy(target, {
    get(database, property, receiver) {
      if (property !== 'session') return Reflect.get(database, property, receiver) as unknown;
      const session = Reflect.get(database, property, receiver) as object;
      return new Proxy(session, {
        get(inner, name, innerReceiver) {
          const value = Reflect.get(inner, name, innerReceiver) as unknown;
          if (name !== 'prepareQuery' || typeof value !== 'function') return value;
          return (...args: unknown[]) => {
            onStatement();
            return (value as (...a: unknown[]) => unknown).apply(inner, args);
          };
        },
      });
    },
  }) as Database;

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

  it('FR-5.14: a voice message round-trips durationMs and peaks through send, history and the media-ownership read', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const senderId = testUserId();
    const peaks = Array.from({ length: 48 }, (_, i) => (i * 5) % 256);
    const key = `uploads/${senderId}/voice`;

    const sent = await repository.send(
      conversationId,
      senderId,
      { value: 'audio' },
      '',
      uuidv7(),
      new Date(),
      { key, contentType: 'audio/webm', sizeBytes: 21_000, durationMs: 34_000, peaks },
    );
    if (!sent.ok) throw new Error('expected ok');
    expect(sent.value.attachment).toEqual({
      key,
      contentType: 'audio/webm',
      sizeBytes: 21_000,
      durationMs: 34_000,
      peaks,
    });

    const history = await repository.historyBefore(conversationId, null, 0, 10);
    if (!history.ok) throw new Error('expected ok');
    expect(history.value.find((m) => m.id === sent.value.id)?.attachment).toEqual(sent.value.attachment);

    // D-53 / D-163: the view-url route's ownership check treats an audio key like any other.
    const belongs = await repository.mediaBelongsToConversation(conversationId, key, 0);
    expect(belongs.ok && belongs.value).toBe(true);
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

/**
 * T13 — `MessageDto.senderDisplayName`, and the gate the defect that produced
 * it slipped through.
 *
 * ### What went wrong, and why nothing caught it
 *
 * Every statement in this repository grew a read of `identity.profiles`. Two
 * of them are `select`s with a `left join`; the other two are an
 * `insert … returning` and an `update … returning`, which may not carry a
 * join at all and use a correlated scalar subquery instead. That subquery is
 * **new SQL that no test in this repository had ever asked Postgres to run**:
 * `retract` and `findById` had no integration coverage whatsoever, and the
 * two that did (`send`, `historyBefore`) asserted ids, bodies and seqs and
 * never the name — so drizzle could emit anything at all for the new
 * expression and every gate stayed green. The first thing to actually execute
 * it was a human sending a message through the running app, which answered
 * 500.
 *
 * That is the shape of `docs/ops/servant-findings.md`'s recurring failure: a
 * value correct at both ends with nothing exercising the link between them.
 * Unit tests cannot close it, because the thing under test is what Postgres
 * does with generated SQL, and a fake has no opinion about that.
 *
 * So this block calls **all four** methods against real Postgres and asserts
 * the resolved name on each, including the two branches that only exist at
 * runtime: `on conflict do update` (a resend, which returns the *existing*
 * row) and the `update … where retracted_at is null` miss that falls back to
 * `findById`. If the emitted SQL is invalid, these fail with the driver's own
 * error rather than passing on a shape nobody ran.
 */
describe('the message repository: the sender name travels with the message (T13)', () => {
  it('send resolves the sender name, and historyBefore returns the same one', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Nguyễn Hoàng Phú' });

    const sent = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'xin chào',
      uuidv7(),
      new Date(),
    );
    const history = await repository.historyBefore(conversationId, null, 0, 10);

    expect(sent.ok).toBe(true);
    expect(history.ok).toBe(true);
    if (!sent.ok || !history.ok) return;
    // The insert's `returning` subquery — the statement the 500 came from.
    expect(sent.value.senderDisplayName).toBe('Nguyễn Hoàng Phú');
    // The select's `left join`. The two must agree, or one message reads two
    // ways depending on which route fetched it.
    expect(history.value.find((m) => m.id === sent.value.id)?.senderDisplayName).toBe('Nguyễn Hoàng Phú');
  });

  it('a resend returns the existing row WITH its name — the on-conflict branch, which a first insert never reaches', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Trần Thị Bình' });
    const clientMsgId = uuidv7();

    const first = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'một',
      clientMsgId,
      new Date(),
    );
    const again = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'một',
      clientMsgId,
      new Date(),
    );

    expect(first.ok && again.ok).toBe(true);
    if (!first.ok || !again.ok) return;
    expect(again.value.seq).toBe(first.value.seq);
    expect(again.value.senderDisplayName).toBe('Trần Thị Bình');
  });

  it('findById resolves the name — this method had no integration coverage at all before T13', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Lê Văn Cường' });
    const { id: messageId } = await createTestMessage(conversationId, { senderId: sender.id });

    const found = await repository.findById(messageId);

    expect(found.ok).toBe(true);
    if (!found.ok) return;
    expect(found.value.senderDisplayName).toBe('Lê Văn Cường');
  });

  it('retract keeps the name and drops the body (FR-5.6, FR-7.2) — asserted through toMessageDto, the boundary a client actually sees', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Phạm Minh Đức' });
    const { id: messageId } = await createTestMessage(conversationId, {
      senderId: sender.id,
      body: 'tin nhắn sẽ bị thu hồi',
    });

    const retracted = await repository.retract(messageId, sender.id, null, new Date());

    expect(retracted.ok).toBe(true);
    if (!retracted.ok) return;
    const dto = toMessageDto(retracted.value);
    // The words are gone…
    expect(dto.body).toBe('');
    expect(dto.retractedAt).toBeDefined();
    // …and the name is not. It is the same fact `senderId` already carries,
    // and `listForUser` has named the sender of a retracted last message since
    // T10 — dropping it here would make the list and the thread disagree.
    expect(dto.senderDisplayName).toBe('Phạm Minh Đức');
    expect(dto.senderId).toBe(sender.id);
  });

  it('retracting twice still returns the name — the update matches no row and falls back to findById', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Đỗ Thu Hà' });
    const { id: messageId } = await createTestMessage(conversationId, { senderId: sender.id });

    await repository.retract(messageId, sender.id, null, new Date());
    const second = await repository.retract(messageId, sender.id, null, new Date());

    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.value.senderDisplayName).toBe('Đỗ Thu Hà');
  });

  it('a sender identity has no profile row for reads back as null, never as a missing message', async () => {
    // Possible because there is no foreign key to `identity.profiles` (D-104).
    // The join has to be `left`, or this message would vanish from history.
    const { id: conversationId } = await createTestGroupConversation();
    const stranger = testUserId();

    const sent = await repository.send(
      conversationId,
      stranger,
      { value: 'text' },
      'ai đó',
      uuidv7(),
      new Date(),
    );
    const history = await repository.historyBefore(conversationId, null, 0, 10);

    expect(sent.ok && history.ok).toBe(true);
    if (!sent.ok || !history.ok) return;
    expect(sent.value.senderDisplayName).toBeNull();
    expect(history.value.map((m) => m.id)).toContain(sent.value.id);
    expect(history.value.find((m) => m.id === sent.value.id)?.senderDisplayName).toBeNull();
  });

  it('a soft-deleted profile still resolves, with its real name — that is what the soft delete is for', async () => {
    // AGENTS rule 6 / NFR-10: nothing is ever hard-deleted so that a reference
    // stays resolvable. `external-tables.ts` does not even declare
    // `deleted_at`, so no query here can accidentally start filtering on it.
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Võ Thị Lan' });
    const { id: messageId } = await createTestMessage(conversationId, { senderId: sender.id });

    await softDeleteTestProfile(sender.id);

    const history = await repository.historyBefore(conversationId, null, 0, 10);
    const found = await repository.findById(messageId);

    expect(history.ok && found.ok).toBe(true);
    if (!history.ok || !found.ok) return;
    expect(found.value.senderDisplayName).toBe('Võ Thị Lan');
    expect(history.value.find((m) => m.id === messageId)?.senderDisplayName).toBe('Võ Thị Lan');
  });

  it('historyBefore reads a page of many senders in ONE statement — the name must never become an N+1', async () => {
    // The counting seam is drizzle's session rather than `db.execute`, because
    // this repository goes through the query builder (`select`/`insert`/
    // `update`) and never `execute` — the proxy `conversation-repository.test.ts`
    // uses for `listForUser`'s raw statement would count zero here and pass
    // however many queries ran.
    const { id: conversationId } = await createTestGroupConversation();
    for (let i = 0; i < 4; i += 1) {
      const sender = await createTestProfile({ displayName: `Người ${i}` });
      await createTestMessage(conversationId, { senderId: sender.id });
    }

    let statements = 0;
    const result = await createMessageRepository(
      countingStatements(db, () => {
        statements += 1;
      }),
    ).historyBefore(conversationId, null, 0, 10);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.length).toBe(4);
    expect(result.value.map((m) => m.senderDisplayName).sort()).toEqual([
      'Người 0',
      'Người 1',
      'Người 2',
      'Người 3',
    ]);
    expect(statements).toBe(1);
  });

  it('send is ONE statement, and the counter is not vacuous — a second retraction is two', async () => {
    // The negative control. A counter that silently never fired would report
    // one everywhere, including here, so this pins a case whose answer is
    // known to be two: `retract` misses its `where retracted_at is null`
    // guard the second time and falls back to `findById`. If both numbers
    // below were produced by the same broken proxy they could not differ.
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Bùi Anh Khoa' });

    let sends = 0;
    const sent = await createMessageRepository(
      countingStatements(db, () => {
        sends += 1;
      }),
    ).send(conversationId, sender.id, { value: 'text' }, 'hai', uuidv7(), new Date());

    expect(sent.ok).toBe(true);
    if (!sent.ok) return;
    expect(sent.value.senderDisplayName).toBe('Bùi Anh Khoa');
    // The insert and the name it returns: one round trip. `send` is the hot
    // write path (FR-4.4), and a name bought with a second one would put back
    // exactly the cost release #5 took off it.
    expect(sends).toBe(1);

    await repository.retract(sent.value.id, sender.id, null, new Date());
    let secondRetraction = 0;
    await createMessageRepository(
      countingStatements(db, () => {
        secondRetraction += 1;
      }),
    ).retract(sent.value.id, sender.id, null, new Date());

    expect(secondRetraction).toBe(2);
  });
});

describe('the message repository: listInRange (E18 FR-10.3)', () => {
  it('returns live non-retracted text messages in [fromSeq, toSeq] strictly above joinedAtSeq in ascending seq order', async () => {
    const { id: conversationId } = await createTestGroupConversation();
    const sender = await createTestProfile({ displayName: 'Trần Văn Minh' });

    const beforeJoin = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'before join text',
      uuidv7(),
      new Date(),
    );
    const live1 = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'first after join',
      uuidv7(),
      new Date(),
    );
    const imageMsg = await repository.send(
      conversationId,
      sender.id,
      { value: 'image' },
      '',
      uuidv7(),
      new Date(),
      {
        key: `uploads/${sender.id}/photo.png`,
        contentType: 'image/png',
        sizeBytes: 1234,
      },
    );
    const retractedMsg = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'will retract',
      uuidv7(),
      new Date(),
    );
    const deletedMsg = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'will delete',
      uuidv7(),
      new Date(),
    );
    const whitespaceMsg = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      '   \n\t  ',
      uuidv7(),
      new Date(),
    );
    const live2 = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'second after join',
      uuidv7(),
      new Date(),
    );
    const live3 = await repository.send(
      conversationId,
      sender.id,
      { value: 'text' },
      'third after join',
      uuidv7(),
      new Date(),
    );

    if (
      !beforeJoin.ok ||
      !live1.ok ||
      !imageMsg.ok ||
      !retractedMsg.ok ||
      !deletedMsg.ok ||
      !whitespaceMsg.ok ||
      !live2.ok ||
      !live3.ok
    ) {
      throw new Error('failed to seed test messages');
    }

    await repository.retract(retractedMsg.value.id, sender.id, null, new Date());
    await sql`update chat.messages set deleted_at = now() where id = ${deletedMsg.value.id}`;

    // System message inside range should also be filtered out by `kind = 'text'`.
    const sysRows = await sql<{ seq: string }[]>`
      insert into chat.messages (id, conversation_id, sender_id, kind, body, client_msg_id)
      values (${uuidv7()}, ${conversationId}, ${sender.id}, 'system', '', ${uuidv7()})
      returning seq
    `;
    const sysSeq = Number(sysRows[0]?.seq ?? live3.value.seq);

    const listed = await repository.listInRange(
      conversationId,
      beforeJoin.value.seq,
      sysSeq,
      beforeJoin.value.seq,
      50,
    );
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;

    expect(listed.value.map((m) => m.id)).toEqual([live1.value.id, live2.value.id, live3.value.id]);
    expect(listed.value.map((m) => m.seq)).toEqual([live1.value.seq, live2.value.seq, live3.value.seq]);
    expect(listed.value[0]?.senderDisplayName).toBe('Trần Văn Minh');

    const capped = await repository.listInRange(
      conversationId,
      live1.value.seq,
      live3.value.seq,
      beforeJoin.value.seq,
      2,
    );
    expect(capped.ok).toBe(true);
    if (!capped.ok) return;
    expect(capped.value.map((m) => m.id)).toEqual([live1.value.id, live2.value.id]);

    const preJoinOnly = await repository.listInRange(
      conversationId,
      1,
      beforeJoin.value.seq,
      beforeJoin.value.seq,
      10,
    );
    expect(preJoinOnly.ok).toBe(true);
    if (!preJoinOnly.ok) return;
    expect(preJoinOnly.value).toEqual([]);
  });
});
