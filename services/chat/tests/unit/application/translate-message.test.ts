import { describe, expect, it } from 'vitest';
import { appError, ErrorCode, rateLimited, unavailable } from '@ott/kernel';
import { translateMessage } from '@chat/application/translate-message.js';
import type { Message } from '@chat/domain/message.js';
import { FakeAiTextPort, FakeMembershipRepository, FakeMessageRepository } from '@chat/tests/unit/fakes.js';

const CONV_1 = '01900000-0000-7000-8000-000000000001';
const USER_ALICE = '00000000-0000-7000-8000-000000000001';
const USER_BOB = '00000000-0000-7000-8000-000000000002';

function makeMsg(overrides: Partial<Message> & { id: string; seq: number }): Message {
  return {
    conversationId: CONV_1,
    senderId: USER_BOB,
    kind: { value: 'text' },
    body: 'Hôm nay họp lúc mấy giờ vậy bạn ơi?',
    clientMsgId: `c-${overrides.id}`,
    createdAt: new Date('2026-11-10T00:00:00Z'),
    deletedAt: null,
    retractedAt: null,
    retractedBy: null,
    retractedReason: null,
    ...overrides,
  };
}

describe('translateMessage Use Case (FR-10.2, D-143)', () => {
  it('translates an unaccented Vietnamese or foreign message into target language and passes per-attempt idempotencyKey', async () => {
    const msgId = '01900000-0000-7000-8000-000000001001';
    const messages = new FakeMessageRepository([
      makeMsg({ id: msgId, seq: 10, body: 'hom nay may gio hop vay ban oi' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 10,
        lastDeliveredSeq: 10,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setResult({ text: 'What time is the meeting today?', cached: false });

    const res = await translateMessage(
      { memberships, messages, aiText, newId: () => 'attempt-uuid-1' },
      { callerId: USER_ALICE, messageId: msgId, conversationId: CONV_1, targetLang: 'en' },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        messageId: msgId,
        targetLang: 'en',
        text: 'What time is the meeting today?',
        cached: false,
      },
    });
    expect(aiText.calls).toHaveLength(1);
    expect(aiText.calls[0]?.feature).toBe('translate');
    expect(aiText.calls[0]?.callerUserId).toBe(USER_ALICE);
    expect(aiText.calls[0]?.idempotencyKey).toBe('attempt-uuid-1');
    expect(aiText.calls[0]?.options?.maxTokens).toBe(2048);
    expect(aiText.calls[0]?.options?.temperature).toBe(0.1);
  });

  it('short-circuits without calling AI when text is already unambiguously in targetLang', async () => {
    const msgId = '01900000-0000-7000-8000-000000001002';
    const messages = new FakeMessageRepository([
      makeMsg({ id: msgId, seq: 10, body: 'Hôm nay nhóm mình họp lúc 2 giờ chiều nhé' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 10,
        lastDeliveredSeq: 10,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const res = await translateMessage(
      { memberships, messages, aiText, newId: () => 'unused' },
      { callerId: USER_ALICE, messageId: msgId, conversationId: CONV_1, targetLang: 'vi' },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        messageId: msgId,
        targetLang: 'vi',
        text: 'Hôm nay nhóm mình họp lúc 2 giờ chiều nhé',
        cached: false,
        skipped: true,
      },
    });
    expect(aiText.calls).toHaveLength(0);
  });

  it('rejects non-member with 403 even if conversationId mismatches or points to retracted msg', async () => {
    const msgId = '01900000-0000-7000-8000-000000001003';
    const messages = new FakeMessageRepository([
      makeMsg({ id: msgId, seq: 10, retractedAt: new Date('2026-11-10T01:00:00Z') }),
    ]);
    const memberships = new FakeMembershipRepository([]);
    const aiText = new FakeAiTextPort();

    const res = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, messageId: msgId, targetLang: 'en', conversationId: CONV_1 },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(ErrorCode.Forbidden);
  });

  it('rejects messages at or below joinedAtSeq with 403 before exposing retracted or kind state', async () => {
    const msgId = '01900000-0000-7000-8000-000000001004';
    const messages = new FakeMessageRepository([
      makeMsg({ id: msgId, seq: 5, retractedAt: new Date('2026-11-10T01:00:00Z') }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 5,
        lastReadSeq: 5,
        lastDeliveredSeq: 5,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const res = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, messageId: msgId, conversationId: CONV_1, targetLang: 'en' },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(ErrorCode.Forbidden);
  });

  it('rejects retracted message with 409 and non-text message with 400', async () => {
    const retractedId = '01900000-0000-7000-8000-000000001005';
    const imageId = '01900000-0000-7000-8000-000000001006';
    const messages = new FakeMessageRepository([
      makeMsg({ id: retractedId, seq: 10, retractedAt: new Date('2026-11-10T01:00:00Z') }),
      makeMsg({ id: imageId, seq: 11, kind: { value: 'image' }, body: '' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 11,
        lastDeliveredSeq: 11,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const retractedRes = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, messageId: retractedId, conversationId: CONV_1, targetLang: 'en' },
    );
    expect(retractedRes.ok).toBe(false);
    if (!retractedRes.ok) expect(retractedRes.error.code).toBe(ErrorCode.Conflict);

    const imageRes = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, messageId: imageId, conversationId: CONV_1, targetLang: 'en' },
    );
    expect(imageRes.ok).toBe(false);
    if (!imageRes.ok) expect(imageRes.error.code).toBe(ErrorCode.Invalid);
    expect(aiText.calls).toHaveLength(0);
  });

  it('returns 404 when message is soft-deleted or belongs to another conversation', async () => {
    const deletedId = '01900000-0000-7000-8000-000000001007';
    const otherMsgId = '01900000-0000-7000-8000-000000001008';
    const messages = new FakeMessageRepository([
      makeMsg({ id: deletedId, seq: 10, deletedAt: new Date('2026-11-10T01:00:00Z') }),
      makeMsg({ id: otherMsgId, conversationId: '01900000-0000-7000-8000-000000000099', seq: 1 }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 10,
        lastDeliveredSeq: 10,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const deletedRes = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, messageId: deletedId, conversationId: CONV_1, targetLang: 'en' },
    );
    expect(deletedRes.ok).toBe(false);
    if (!deletedRes.ok) expect(deletedRes.error.code).toBe(ErrorCode.NotFound);

    const mismatchRes = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, messageId: otherMsgId, targetLang: 'en', conversationId: CONV_1 },
    );
    expect(mismatchRes.ok).toBe(false);
    if (!mismatchRes.ok) expect(mismatchRes.error.code).toBe(ErrorCode.NotFound);
  });

  it('propagates AI RateLimited (429 + detail) and Unavailable (503) errors', async () => {
    const msgId = '01900000-0000-7000-8000-000000001009';
    const messages = new FakeMessageRepository([makeMsg({ id: msgId, seq: 10 })]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 10,
        lastDeliveredSeq: 10,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setError(
      appError(ErrorCode.RateLimited, 'User daily AI quota exceeded', {
        retryAfterSec: 1200,
        resetAt: '2026-11-11T00:00:00.000Z',
        scope: 'user_daily',
      }),
    );

    const limitedRes = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, messageId: msgId, conversationId: CONV_1, targetLang: 'en' },
    );
    expect(limitedRes.ok).toBe(false);
    if (!limitedRes.ok) {
      expect(limitedRes.error.code).toBe(ErrorCode.RateLimited);
      expect(limitedRes.error.detail).toEqual({
        retryAfterSec: 1200,
        resetAt: '2026-11-11T00:00:00.000Z',
        scope: 'user_daily',
      });
    }

    aiText.setError(unavailable('Kill switch active'));
    const unavailRes = await translateMessage(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, messageId: msgId, conversationId: CONV_1, targetLang: 'en' },
    );
    expect(unavailRes.ok).toBe(false);
    if (!unavailRes.ok) expect(unavailRes.error.code).toBe(ErrorCode.Unavailable);
    expect(rateLimited('x', 5).code).toBe(ErrorCode.RateLimited);
  });
});
