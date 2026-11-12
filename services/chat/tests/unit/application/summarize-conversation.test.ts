import { describe, expect, it } from 'vitest';
import { appError, ErrorCode, unavailable } from '@ott/kernel';
import { summarizeConversation } from '@chat/application/summarize-conversation.js';
import { buildSummarizePrompt } from '@chat/domain/ai-text.js';
import type { Message } from '@chat/domain/message.js';
import { FakeAiTextPort, FakeMembershipRepository, FakeMessageRepository } from '@chat/tests/unit/fakes.js';

const CONV_1 = '01900000-0000-7000-8000-000000000001';
const USER_ALICE = '00000000-0000-7000-8000-000000000001';
const USER_BOB = '00000000-0000-7000-8000-000000000002';

function makeMsg(overrides: Partial<Message> & { id: string; seq: number }): Message {
  return {
    conversationId: CONV_1,
    senderId: USER_ALICE,
    kind: { value: 'text' },
    body: `message-${overrides.seq}`,
    clientMsgId: `c-${overrides.id}`,
    createdAt: new Date('2026-11-10T00:00:00Z'),
    deletedAt: null,
    retractedAt: null,
    retractedBy: null,
    retractedReason: null,
    ...overrides,
  };
}

describe('summarizeConversation Use Case (FR-10.3, D-143)', () => {
  it('filters out deleted, retracted, system, and attachment messages, anonymizes speakers, and calls AI', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm1', seq: 1, senderId: USER_BOB, body: 'Old message before Alice joined' }),
      makeMsg({
        id: 'm2',
        seq: 2,
        senderId: USER_BOB,
        body: 'Chốt deadline thứ 6 nhé',
        deletedAt: new Date(),
      }),
      makeMsg({
        id: 'm3',
        seq: 3,
        senderId: USER_BOB,
        body: 'Retracted draft',
        retractedAt: new Date('2026-11-10T01:00:00Z'),
      }),
      makeMsg({ id: 'm4', seq: 4, senderId: USER_BOB, kind: { value: 'system' }, body: '' }),
      makeMsg({ id: 'm5', seq: 5, senderId: USER_BOB, kind: { value: 'image' }, body: '' }),
      makeMsg({ id: 'm6', seq: 6, senderId: USER_ALICE, body: 'Hôm nay họp lúc mấy giờ?' }),
      makeMsg({ id: 'm7', seq: 7, senderId: USER_BOB, body: '2h chiều nhé bạn' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 7,
        lastDeliveredSeq: 7,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setResult({ text: '- Cuộc họp diễn ra lúc 2h chiều.', cached: false });

    const res = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'sum-attempt-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 2, toSeq: 7, targetLang: 'vi' },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        conversationId: CONV_1,
        fromSeq: 2,
        toSeq: 7,
        messageCount: 2,
        targetLang: 'vi',
        summary: '- Cuộc họp diễn ra lúc 2h chiều.',
        cached: false,
      },
    });
    expect(aiText.calls).toHaveLength(1);
    const call = aiText.calls[0];
    expect(call?.feature).toBe('summarize');
    expect(call?.idempotencyKey).toBe('sum-attempt-1');
    expect(call?.options?.maxTokens).toBe(800);
    expect(call?.options?.temperature).toBe(0.1);
    expect(call?.prompt).toContain('Speaker 1: Hôm nay họp lúc mấy giờ?');
    expect(call?.prompt).toContain('Speaker 2: 2h chiều nhé bạn');
    expect(call?.prompt).not.toContain('Retracted draft');
    expect(call?.prompt).not.toContain(USER_ALICE);
    expect(call?.prompt).not.toContain(USER_BOB);
  });

  it('rejects non-member and ranges <= joinedAtSeq with 403', async () => {
    const messages = new FakeMessageRepository([makeMsg({ id: 'm1', seq: 5, body: 'hello' })]);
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

    const nonMember = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_BOB, conversationId: CONV_1, fromSeq: 6, toSeq: 10 },
    );
    expect(nonMember.ok).toBe(false);
    if (!nonMember.ok) expect(nonMember.error.code).toBe(ErrorCode.Forbidden);

    const preJoin = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 5, toSeq: 10 },
    );
    expect(preJoin.ok).toBe(false);
    if (!preJoin.ok) expect(preJoin.error.code).toBe(ErrorCode.Forbidden);
  });

  it('summarizes sparse global seq ranges (> 200 seq span) when actual text message count <= 200', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm10', seq: 10, senderId: USER_ALICE, body: 'Chốt phạm vi release' }),
      makeMsg({ id: 'm250', seq: 250, senderId: USER_BOB, body: 'Đồng ý phương án A' }),
      makeMsg({ id: 'm500', seq: 500, senderId: USER_ALICE, body: 'Triển khai trong tuần này nhé' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 500,
        lastDeliveredSeq: 500,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setResult({ text: '- Chốt phương án A.', cached: false });

    const res = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'sum-sparse-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 10, toSeq: 500, targetLang: 'vi' },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        conversationId: CONV_1,
        fromSeq: 10,
        toSeq: 500,
        messageCount: 3,
        targetLang: 'vi',
        summary: '- Chốt phương án A.',
        cached: false,
      },
    });
    if (res.ok) {
      expect('truncated' in res.value).toBe(false);
    }
    expect(aiText.calls).toHaveLength(1);
  });

  it('rejects > 200 actual eligible messages or empty text range with 400 and avoids AI calls', async () => {
    const tooManyMessages = Array.from({ length: 201 }, (_, i) =>
      makeMsg({ id: `m-${i + 2}`, seq: i + 2, body: `Message ${i + 2}` }),
    );
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm-img', seq: 1, kind: { value: 'image' }, body: '' }),
      ...tooManyMessages,
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 202,
        lastDeliveredSeq: 202,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const tooWide = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 2, toSeq: 202 },
    );
    expect(tooWide.ok).toBe(false);
    if (!tooWide.ok) expect(tooWide.error.code).toBe(ErrorCode.Invalid);
    expect(aiText.calls).toHaveLength(0);

    const emptyText = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 1, toSeq: 1 },
    );
    expect(emptyText.ok).toBe(false);
    if (!emptyText.ok) expect(emptyText.error.code).toBe(ErrorCode.Invalid);
    expect(aiText.calls).toHaveLength(0);
  });

  it('rejects > 200 non-empty text messages even when preceded by whitespace-only text messages', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'ws-1', seq: 2, body: '   ' }),
      makeMsg({ id: 'ws-2', seq: 3, body: '\n\t  ' }),
      ...Array.from({ length: 201 }, (_, i) =>
        makeMsg({ id: `real-${i}`, seq: i + 4, body: `Real message ${i + 1}` }),
      ),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 204,
        lastDeliveredSeq: 204,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const res = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'ws-mixed-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 2, toSeq: 204 },
    );

    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe(ErrorCode.Invalid);
    expect(aiText.calls).toHaveLength(0);
  });

  it('sets truncated: true and reports includedCount when prompt exceeds MAX_SUMMARIZE_PROMPT_CHARS', async () => {
    const longBody = 'x'.repeat(1_400);
    const seedMessages = Array.from({ length: 20 }, (_, i) =>
      makeMsg({ id: `long-${i}`, seq: i + 2, senderId: i % 2 === 0 ? USER_ALICE : USER_BOB, body: longBody }),
    );
    const messages = new FakeMessageRepository(seedMessages);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 21,
        lastDeliveredSeq: 21,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setResult({ text: '- Tóm tắt rút gọn.', cached: false });

    const res = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'sum-trunc-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 2, toSeq: 21, targetLang: 'vi' },
    );
    const expectedPrompt = buildSummarizePrompt(seedMessages, 'vi');

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.truncated).toBe(true);
      expect(res.value.messageCount).toBe(expectedPrompt.includedCount);
      expect(res.value.messageCount).toBeLessThan(20);
    }
    expect(aiText.calls).toHaveLength(1);
  });

  it('propagates AI RateLimited and Unavailable errors', async () => {
    const messages = new FakeMessageRepository([makeMsg({ id: 'm2', seq: 2, body: 'Hello' })]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 2,
        lastDeliveredSeq: 2,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setError(
      appError(ErrorCode.RateLimited, 'Global daily AI budget exceeded', { retryAfterSec: 900 }),
    );

    const limited = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 2, toSeq: 2 },
    );
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.error.code).toBe(ErrorCode.RateLimited);

    aiText.setError(unavailable('AI provider disabled'));
    const unavail = await summarizeConversation(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, conversationId: CONV_1, fromSeq: 2, toSeq: 2 },
    );
    expect(unavail.ok).toBe(false);
    if (!unavail.ok) expect(unavail.error.code).toBe(ErrorCode.Unavailable);
  });
});
