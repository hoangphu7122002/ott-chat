import { describe, expect, it } from 'vitest';
import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import { postAiAsk, postAiSummarize, postAiTranslate } from '@chat/adapters/inbound/http/handlers/ai.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { Message } from '@chat/domain/message.js';
import {
  FakeAiTextPort,
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const CONV_1 = '01900000-0000-7000-8000-000000000001';
const MSG_1 = '01900000-0000-7000-8000-000000001001';
const MSG_2 = '01900000-0000-7000-8000-000000001002';
const USER_ALICE = '00000000-0000-7000-8000-000000000001';

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: USER_ALICE, email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const seedMsg: Message = {
  id: MSG_1,
  conversationId: CONV_1,
  senderId: USER_ALICE,
  kind: { value: 'text' },
  body: 'hom nay hop may gio vay ban',
  clientMsgId: 'c-1',
  seq: 5,
  createdAt: new Date('2026-11-10T00:00:00Z'),
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
};

const seedMentionMsg: Message = {
  id: MSG_2,
  conversationId: CONV_1,
  senderId: USER_ALICE,
  kind: { value: 'text' },
  body: '@ottAI mấy giờ họp vậy?',
  clientMsgId: 'c-2',
  seq: 6,
  createdAt: new Date('2026-11-10T00:01:00Z'),
  deletedAt: null,
  retractedAt: null,
  retractedBy: null,
  retractedReason: null,
};

function makeDeps(overrides: Partial<ChatDeps> = {}, withAi = true, withNewId = true): ChatDeps {
  const aiText = new FakeAiTextPort();
  aiText.setResult({ text: 'Translated or summarized text', cached: false });
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository([
      {
        conversationId: CONV_1,
        userId: USER_ALICE,
        role: { value: 'member' },
        joinedAtSeq: 1,
        lastReadSeq: 6,
        lastDeliveredSeq: 6,
        deletedAt: null,
      },
    ]),
    messages: new FakeMessageRepository([seedMsg, seedMentionMsg]),
    ...(withAi ? { aiText } : {}),
    ...(withNewId ? { newId: () => 'attempt-1' } : {}),
    clock: fixedClock(new Date('2026-11-10T00:00:00Z')),
    verifyAccessToken,
    ...overrides,
  });
}

function req(
  body: unknown,
  headers: Record<string, string> = { authorization: 'Bearer alice-token' },
): HttpRequest {
  return { headers, params: {}, query: {}, body };
}

describe('AI Chat HTTP Handlers (FR-10.2, FR-10.3)', () => {
  it('returns 401 without Bearer JWT', async () => {
    const deps = makeDeps();
    expect(
      (await postAiTranslate(deps, req({ messageId: MSG_1, conversationId: CONV_1, targetLang: 'en' }, {})))
        .status,
    ).toBe(401);
    expect(
      (await postAiSummarize(deps, req({ conversationId: CONV_1, fromSeq: 2, toSeq: 5 }, {}))).status,
    ).toBe(401);
  });

  it('returns 503 when deps.aiText is not configured', async () => {
    const withoutAi = makeDeps({}, false);
    expect(
      (await postAiTranslate(withoutAi, req({ messageId: MSG_1, conversationId: CONV_1, targetLang: 'en' })))
        .status,
    ).toBe(503);
    expect(
      (await postAiSummarize(withoutAi, req({ conversationId: CONV_1, fromSeq: 2, toSeq: 5 }))).status,
    ).toBe(503);
  });

  it('returns 503 when deps.newId is not configured', async () => {
    const withoutNewId = makeDeps({}, true, false);
    expect(
      (
        await postAiTranslate(
          withoutNewId,
          req({ messageId: MSG_1, conversationId: CONV_1, targetLang: 'en' }),
        )
      ).status,
    ).toBe(503);
    expect(
      (await postAiSummarize(withoutNewId, req({ conversationId: CONV_1, fromSeq: 2, toSeq: 5 }))).status,
    ).toBe(503);
  });

  it('returns 400 for invalid Zod payload shape or missing conversationId', async () => {
    const deps = makeDeps();
    expect(
      (await postAiTranslate(deps, req({ messageId: 'bad', conversationId: CONV_1, targetLang: 'fr' })))
        .status,
    ).toBe(400);
    expect((await postAiTranslate(deps, req({ messageId: MSG_1, targetLang: 'en' }))).status).toBe(400);
    expect((await postAiSummarize(deps, req({ conversationId: 'bad', fromSeq: 0, toSeq: 5 }))).status).toBe(
      400,
    );
  });

  it('returns 400 when targetLang is not supported by domain vocabulary (e.g. fr)', async () => {
    const deps = makeDeps();
    expect(
      (await postAiTranslate(deps, req({ messageId: MSG_1, conversationId: CONV_1, targetLang: 'fr' })))
        .status,
    ).toBe(400);
    expect(
      (await postAiSummarize(deps, req({ conversationId: CONV_1, fromSeq: 2, toSeq: 5, targetLang: 'fr' })))
        .status,
    ).toBe(400);
  });

  it('returns 200 on valid translate and summarize requests', async () => {
    const deps = makeDeps();
    const tr = await postAiTranslate(
      deps,
      req({ messageId: MSG_1, conversationId: CONV_1, targetLang: 'en' }),
    );
    expect(tr.status).toBe(200);
    expect(tr.body).toEqual({
      messageId: MSG_1,
      targetLang: 'en',
      text: 'Translated or summarized text',
      cached: false,
    });

    const sum = await postAiSummarize(deps, req({ conversationId: CONV_1, fromSeq: 2, toSeq: 5 }));
    expect(sum.status).toBe(200);
    expect(sum.body).toEqual({
      conversationId: CONV_1,
      fromSeq: 2,
      toSeq: 5,
      messageCount: 1,
      targetLang: 'vi',
      summary: 'Translated or summarized text',
      cached: false,
    });
  });

  it('returns 429 with retry-after header and structured detail when quota is exceeded', async () => {
    const aiText = new FakeAiTextPort();
    aiText.setError(
      appError(ErrorCode.RateLimited, 'User daily AI quota exceeded', {
        retryAfterSec: 720,
        resetAt: '2026-11-11T00:00:00.000Z',
        scope: 'user_daily',
      }),
    );
    const deps = makeDeps({ aiText });

    const tr = await postAiTranslate(
      deps,
      req({ messageId: MSG_1, conversationId: CONV_1, targetLang: 'en' }),
    );
    expect(tr.status).toBe(429);
    expect(tr.headers?.['retry-after']).toBe('720');
    expect(tr.body).toEqual({
      error: {
        code: 'RATE_LIMITED',
        message: 'User daily AI quota exceeded',
        detail: {
          retryAfterSec: 720,
          resetAt: '2026-11-11T00:00:00.000Z',
          scope: 'user_daily',
        },
      },
    });
  });

  it('POST /api/v1/ai/ask enforces auth, 503 guards, validation, 200 ok, and 429 rate limits (FR-10.4)', async () => {
    const deps = makeDeps();
    expect((await postAiAsk(deps, req({ messageId: MSG_2, conversationId: CONV_1 }, {}))).status).toBe(401);

    const withoutAi = makeDeps({}, false);
    expect((await postAiAsk(withoutAi, req({ messageId: MSG_2, conversationId: CONV_1 }))).status).toBe(503);

    const withoutNewId = makeDeps({}, true, false);
    expect((await postAiAsk(withoutNewId, req({ messageId: MSG_2, conversationId: CONV_1 }))).status).toBe(
      503,
    );

    expect((await postAiAsk(deps, req({ messageId: 'bad', conversationId: CONV_1 }))).status).toBe(400);
    expect(
      (await postAiAsk(deps, req({ messageId: MSG_2, conversationId: CONV_1, targetLang: 'fr' }))).status,
    ).toBe(400);

    const okRes = await postAiAsk(deps, req({ messageId: MSG_2, conversationId: CONV_1, targetLang: 'vi' }));
    expect(okRes.status).toBe(200);
    expect(okRes.body).toEqual({
      messageId: MSG_2,
      conversationId: CONV_1,
      targetLang: 'vi',
      answer: 'Translated or summarized text',
      contextCount: 1,
      cached: false,
    });

    const aiText = new FakeAiTextPort();
    aiText.setError(
      appError(ErrorCode.RateLimited, 'User daily AI quota exceeded', {
        retryAfterSec: 120,
        resetAt: '2026-11-18T00:00:00.000Z',
        scope: 'user_daily',
      }),
    );
    const limited = await postAiAsk(makeDeps({ aiText }), req({ messageId: MSG_2, conversationId: CONV_1 }));
    expect(limited.status).toBe(429);
    expect(limited.headers?.['retry-after']).toBe('120');
  });
});
