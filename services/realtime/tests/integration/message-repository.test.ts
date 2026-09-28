import { describe, expect, it } from 'vitest';
import { uuidv7 } from '@ott/kernel';
import { createMessageRepository } from '@realtime/adapters/outbound/store/message-repository.js';
import { addMessage, addProfile, db, newUserId, softDeleteProfile } from './support.js';

const repository = createMessageRepository(db);

describe('the message read: findById', () => {
  it('reads back the full row — never the truncated preview an event would carry', async () => {
    const { id, conversationId } = await addMessage({ body: 'the full body, longer than any preview' });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toBeNull();
    expect(result.value?.conversationId).toBe(conversationId);
    expect(result.value?.body).toBe('the full body, longer than any preview');
    expect(result.value?.kind).toBe('text');
    expect(typeof result.value?.seq).toBe('number');
    expect(typeof result.value?.createdAt).toBe('string');
  });

  it('returns null for a message that was retracted/deleted — nothing left to announce', async () => {
    const { id } = await addMessage({ deleted: true });

    const result = await repository.findById(id);

    expect(result).toEqual({ ok: true, value: null });
  });

  it('returns null for a message id that never existed', async () => {
    const result = await repository.findById(uuidv7());

    expect(result).toEqual({ ok: true, value: null });
  });

  it('carries media for an image message — the socket push, not just the history read', async () => {
    const { id } = await addMessage({
      kind: 'image',
      body: '',
      mediaKey: 'uploads/user-1/abc.jpg',
      mediaMeta: { contentType: 'image/jpeg', sizeBytes: 12345 },
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.media).toEqual({
      key: 'uploads/user-1/abc.jpg',
      contentType: 'image/jpeg',
      sizeBytes: 12345,
    });
  });

  it('omits media for a retracted message — still found, but the attachment does not leak', async () => {
    const { id } = await addMessage({
      kind: 'image',
      body: '',
      mediaKey: 'uploads/user-1/retracted.jpg',
      mediaMeta: { contentType: 'image/jpeg', sizeBytes: 999 },
      retracted: true,
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toBeNull();
    expect(result.value?.media).toBeUndefined();
  });

  it('empties body and carries retractedAt/retractedReason for a retracted text message — the socket push must not leak withdrawn text either', async () => {
    const { id } = await addMessage({
      body: 'text the sender asked to withdraw',
      retracted: true,
      retractedReason: 'moderation',
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.body).toBe('');
    expect(typeof result.value?.retractedAt).toBe('string');
    expect(result.value?.retractedReason).toBe('moderation');
  });

  it('carries retractedAt with no retractedReason for a self-retraction — reason is absent, not empty-string', async () => {
    const { id } = await addMessage({ body: 'oops', retracted: true });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(typeof result.value?.retractedAt).toBe('string');
    expect(result.value?.retractedReason).toBeUndefined();
  });

  it('D-121 — carries a system message payload on the socket push, the same shape history returns', async () => {
    const actorId = uuidv7();
    const { id } = await addMessage({
      kind: 'system',
      body: '',
      senderId: actorId,
      systemEvent: { type: 'renamed', actorId, name: 'Film club' },
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.kind).toBe('system');
    expect(result.value?.body).toBe('');
    expect(result.value?.system).toEqual({ type: 'renamed', actorId, name: 'Film club' });
  });

  it("QA-5 — the socket push names a system line's people, by current name, the same as history", async () => {
    const oli = await addProfile({ displayName: 'Oli' });
    const ada = await addProfile({ displayName: 'Ada' });
    const { id } = await addMessage({
      kind: 'system',
      body: '',
      senderId: oli.id,
      systemEvent: { type: 'member_removed', actorId: oli.id, userId: ada.id },
    });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const people = Object.fromEntries((result.value?.systemPeople ?? []).map((p) => [p.id, p.displayName]));
    expect(people).toEqual({ [oli.id]: 'Oli', [ada.id]: 'Ada' });
  });

  it('QA-5 — a user message carries no systemPeople', async () => {
    const { id } = await addMessage();
    const result = await repository.findById(id);
    expect(result.ok && result.value).not.toHaveProperty('systemPeople');
  });

  it('D-121 — omits system on a message a user sent', async () => {
    const { id } = await addMessage();
    const result = await repository.findById(id);
    expect(result.ok && result.value).not.toHaveProperty('system');
  });
});

/**
 * T13 — the socket frame and the HTTP response must carry the **same**
 * `MessageDto`, `senderDisplayName` included.
 *
 * `chat/contract/api/socket.ts` says every frame carries the same DTO the HTTP
 * route returns, "never a variant, never a subset". Nothing enforces that: this
 * service rebuilds `MessageDto` by hand because it may not import chat's
 * `toMessageDto` (rule 4), so the two drift independently and only a test on
 * each side notices — which is exactly how release #6 T9 found this repository
 * mirroring the `deletedAt` half of the retraction rule and not the
 * `retractedAt` half.
 *
 * So the field is asserted here, against real Postgres, the same way chat
 * asserts it in `services/chat/tests/integration/message-repository.test.ts`.
 * Without it, a message would show a name when fetched and none when pushed.
 */
describe('the message read: senderDisplayName (T13)', () => {
  it('resolves the sender name, so the pushed frame matches what the HTTP route returns', async () => {
    const sender = await addProfile({ displayName: 'Nguyễn Hoàng Phú' });
    const { id } = await addMessage({ senderId: sender.id });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.senderDisplayName).toBe('Nguyễn Hoàng Phú');
  });

  it('is null — not a missing message — when identity has no profile row for the sender', async () => {
    // Possible because there is no foreign key (D-104), which is why the join
    // is `left`. An `inner` one would drop the message out of the push.
    const { id } = await addMessage({ senderId: newUserId() });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).not.toBeNull();
    expect(result.value?.senderDisplayName).toBeNull();
  });

  it('still resolves for a soft-deleted profile — that is what the soft delete is for', async () => {
    const sender = await addProfile({ displayName: 'Võ Thị Lan' });
    const { id } = await addMessage({ senderId: sender.id });
    await softDeleteProfile(sender.id);

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value?.senderDisplayName).toBe('Võ Thị Lan');
  });

  it('keeps the name on a retracted message, the same as chat (FR-5.6, FR-7.2)', async () => {
    const sender = await addProfile({ displayName: 'Phạm Minh Đức' });
    const { id } = await addMessage({ senderId: sender.id, body: 'thu hồi', retracted: true });

    const result = await repository.findById(id);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The words are withdrawn; who said it is not.
    expect(result.value?.body).toBe('');
    expect(result.value?.senderDisplayName).toBe('Phạm Minh Đức');
  });
});
