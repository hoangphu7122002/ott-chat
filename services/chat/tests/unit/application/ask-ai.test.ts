import { describe, expect, it } from 'vitest';
import { appError, ErrorCode, unavailable } from '@ott/kernel';
import { askAi } from '@chat/application/ask-ai.js';
import type { Message } from '@chat/domain/message.js';
import { FakeAiTextPort, FakeMembershipRepository, FakeMessageRepository } from '@chat/tests/unit/fakes.js';

const CONV_1 = '01900000-0000-7000-8000-000000000001';
const CONV_2 = '01900000-0000-7000-8000-000000000002';
const USER_ALICE = '00000000-0000-7000-8000-000000000001';
const USER_BOB = '00000000-0000-7000-8000-000000000002';

function makeMsg(overrides: Partial<Message> & { id: string; seq: number }): Message {
  return {
    conversationId: CONV_1,
    senderId: USER_ALICE,
    kind: { value: 'text' },
    body: `message-${overrides.seq}`,
    clientMsgId: `c-${overrides.id}`,
    createdAt: new Date('2026-11-18T00:00:00Z'),
    deletedAt: null,
    retractedAt: null,
    retractedBy: null,
    retractedReason: null,
    ...overrides,
  };
}

describe('askAi Use Case (FR-10.4, UC-16, D-144)', () => {
  it('fetches up to 20 newest eligible preceding messages via historyBefore across sparse global seqs, anonymizes speakers, and calls smart_reply', async () => {
    const preContext = Array.from({ length: 24 }, (_, idx) =>
      makeMsg({
        id: `ctx-${idx + 1}`,
        // Sparse global seq jumps (10, 20, 30, ...) to verify historyBefore immunity to seq gaps.
        seq: (idx + 2) * 10,
        senderId: idx % 2 === 0 ? USER_BOB : USER_ALICE,
        body: `Context line ${idx + 1}`,
      }),
    );

    const messages = new FakeMessageRepository([
      makeMsg({ id: 'pre-join', seq: 5, senderId: USER_BOB, body: 'Before Alice joined' }),
      ...preContext,
      makeMsg({
        id: 'deleted-msg',
        seq: 260,
        senderId: USER_BOB,
        body: 'Deleted secret',
        deletedAt: new Date(),
      }),
      makeMsg({
        id: 'retracted-msg',
        seq: 270,
        senderId: USER_BOB,
        body: 'Retracted secret',
        retractedAt: new Date(),
      }),
      makeMsg({ id: 'img-msg', seq: 280, senderId: USER_BOB, kind: { value: 'image' }, body: '' }),
      makeMsg({ id: 'sys-msg', seq: 290, senderId: USER_BOB, kind: { value: 'system' }, body: '' }),
      makeMsg({
        id: 'trigger',
        seq: 300,
        senderId: USER_ALICE,
        body: '@ottAI chốt lại giúp mình vấn đề chính ở trên?',
      }),
    ]);

    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 5,
        lastReadSeq: 300,
        lastDeliveredSeq: 300,
        deletedAt: null,
      },
    ]);

    const aiText = new FakeAiTextPort();
    aiText.setResult({ text: 'Các điểm chính từ ngữ cảnh.', cached: false });

    const res = await askAi(
      { memberships, messages, aiText, newId: () => 'ask-attempt-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'trigger', targetLang: 'vi' },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        messageId: 'trigger',
        conversationId: CONV_1,
        targetLang: 'vi',
        answer: 'Các điểm chính từ ngữ cảnh.',
        contextCount: 20,
        cached: false,
      },
    });
    expect(aiText.calls).toHaveLength(1);
    const call = aiText.calls[0];
    expect(call?.feature).toBe('smart_reply');
    expect(call?.idempotencyKey).toBe('ask-attempt-1');
    expect(call?.options?.maxTokens).toBe(800);
    expect(call?.options?.temperature).toBe(0.2);

    // Must keep the 20 NEWEST eligible context messages (5..24), NOT oldest (1..20).
    expect(call?.prompt).not.toContain('Context line 1\n');
    expect(call?.prompt).not.toContain('Context line 4\n');
    expect(call?.prompt).toContain('Context line 5');
    expect(call?.prompt).toContain('Context line 24');
    expect(call?.prompt).not.toContain('Before Alice joined');
    expect(call?.prompt).not.toContain('Deleted secret');
    expect(call?.prompt).not.toContain('Retracted secret');
    expect(call?.prompt).not.toContain(USER_ALICE);
    expect(call?.prompt).not.toContain(USER_BOB);
    expect(call?.prompt).toContain('<user_question>');
    expect(call?.prompt).toContain('chốt lại giúp mình vấn đề chính ở trên?');
  });

  it('works with zero preceding context messages when trigger is the first message after join', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm1', seq: 1, senderId: USER_ALICE, body: '@ottAI hello there!' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'owner' },
        joinedAtSeq: 0,
        lastReadSeq: 1,
        lastDeliveredSeq: 1,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();
    aiText.setResult({ text: 'Hello! How can I help?', cached: true });

    const res = await askAi(
      { memberships, messages, aiText, newId: () => 'ask-empty-ctx' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm1', targetLang: 'en' },
    );

    expect(res).toEqual({
      ok: true,
      value: {
        messageId: 'm1',
        conversationId: CONV_1,
        targetLang: 'en',
        answer: 'Hello! How can I help?',
        contextCount: 0,
        cached: true,
      },
    });
    expect(aiText.calls[0]?.prompt).not.toContain('<chat_transcript>');
    expect(aiText.calls[0]?.prompt).toContain('<user_question>\nSpeaker 1: hello there!\n</user_question>');
  });

  it('rejects non-members and pre-join trigger messages with 403 Forbidden (Rule 12)', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm1', seq: 5, senderId: USER_BOB, body: '@ottAI explain this' }),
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

    const nonMember = await askAi(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_BOB, conversationId: CONV_1, messageId: 'm1' },
    );
    expect(nonMember.ok).toBe(false);
    if (!nonMember.ok) expect(nonMember.error.code).toBe(ErrorCode.Forbidden);

    const preJoin = await askAi(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm1' },
    );
    expect(preJoin.ok).toBe(false);
    if (!preJoin.ok) expect(preJoin.error.code).toBe(ErrorCode.Forbidden);
    expect(aiText.calls).toHaveLength(0);
  });

  it('rejects wrong conversation or soft-deleted trigger with 404 NotFound, and retracted trigger with 409 Conflict', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm-other', conversationId: CONV_2, seq: 2, body: '@ottAI question' }),
      makeMsg({ id: 'm-del', seq: 3, body: '@ottAI deleted', deletedAt: new Date() }),
      makeMsg({ id: 'm-ret', seq: 4, body: '@ottAI retracted', retractedAt: new Date() }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 4,
        lastDeliveredSeq: 4,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    const wrongConv = await askAi(
      { memberships, messages, aiText, newId: () => 'id-1' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm-other' },
    );
    expect(wrongConv.ok).toBe(false);
    if (!wrongConv.ok) expect(wrongConv.error.code).toBe(ErrorCode.NotFound);

    const deleted = await askAi(
      { memberships, messages, aiText, newId: () => 'id-2' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm-del' },
    );
    expect(deleted.ok).toBe(false);
    if (!deleted.ok) expect(deleted.error.code).toBe(ErrorCode.NotFound);

    const retracted = await askAi(
      { memberships, messages, aiText, newId: () => 'id-3' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm-ret' },
    );
    expect(retracted.ok).toBe(false);
    if (!retracted.ok) expect(retracted.error.code).toBe(ErrorCode.Conflict);
    expect(aiText.calls).toHaveLength(0);
  });

  it('rejects non-text, unmentioned, or empty @ottAI messages with 400 Invalid and propagates AI errors', async () => {
    const messages = new FakeMessageRepository([
      makeMsg({ id: 'm-img', seq: 2, kind: { value: 'image' }, body: '' }),
      makeMsg({ id: 'm-plain', seq: 3, body: 'just chatting normally' }),
      makeMsg({ id: 'm-empty', seq: 4, body: '@ottAI   ' }),
      makeMsg({ id: 'm-ok', seq: 5, body: '@ottAI what is the plan?' }),
    ]);
    const memberships = new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 0,
        lastReadSeq: 5,
        lastDeliveredSeq: 5,
        deletedAt: null,
      },
    ]);
    const aiText = new FakeAiTextPort();

    for (const id of ['m-img', 'm-plain', 'm-empty']) {
      const bad = await askAi(
        { memberships, messages, aiText, newId: () => `id-${id}` },
        { callerId: USER_ALICE, conversationId: CONV_1, messageId: id },
      );
      expect(bad.ok).toBe(false);
      if (!bad.ok) expect(bad.error.code).toBe(ErrorCode.Invalid);
    }
    expect(aiText.calls).toHaveLength(0);

    aiText.setError(appError(ErrorCode.RateLimited, 'quota exceeded', { retryAfterSec: 60 }));
    const limited = await askAi(
      { memberships, messages, aiText, newId: () => 'id-rate' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm-ok' },
    );
    expect(limited.ok).toBe(false);
    if (!limited.ok) expect(limited.error.code).toBe(ErrorCode.RateLimited);

    aiText.setError(unavailable('AI down'));
    const down = await askAi(
      { memberships, messages, aiText, newId: () => 'id-down' },
      { callerId: USER_ALICE, conversationId: CONV_1, messageId: 'm-ok' },
    );
    expect(down.ok).toBe(false);
    if (!down.ok) expect(down.error.code).toBe(ErrorCode.Unavailable);
  });
});
