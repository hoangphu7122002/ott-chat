import { describe, expect, it } from 'vitest';
import {
  parseAddMemberBody,
  parseAskAiBody,
  parseCreateConversationBody,
  parseHistoryQuery,
  parseSendMessageBody,
  parseSetReactionBody,
  parseSummarizeConversationBody,
  parseTransferOwnershipBody,
  parseTranslateMessageBody,
  parseUpdateGroupBody,
} from '@chat/adapters/inbound/http/translate/request.js';
import type { SetReactionRequest } from '@chat/contract/api/message.js';

describe('parseCreateConversationBody', () => {
  it('accepts a direct request', () => {
    const result = parseCreateConversationBody({
      kind: 'direct',
      userId: '00000000-0000-7000-8000-000000000002',
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.kind === 'direct')
      expect(result.value.userId).toBe('00000000-0000-7000-8000-000000000002');
  });

  it('accepts a group request', () => {
    const result = parseCreateConversationBody({
      kind: 'group',
      name: 'Study Group',
      memberIds: ['00000000-0000-7000-8000-000000000002', '00000000-0000-7000-8000-000000000003'],
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.kind === 'group')
      expect(result.value.memberIds).toEqual([
        '00000000-0000-7000-8000-000000000002',
        '00000000-0000-7000-8000-000000000003',
      ]);
  });

  it('rejects a direct request missing userId', () => {
    expect(parseCreateConversationBody({ kind: 'direct' }).ok).toBe(false);
  });

  it('rejects a group request missing memberIds', () => {
    expect(parseCreateConversationBody({ kind: 'group', name: 'Study Group' }).ok).toBe(false);
  });

  it('rejects an unknown kind', () => {
    expect(parseCreateConversationBody({ kind: 'channel' }).ok).toBe(false);
  });
});

describe('parseUpdateGroupBody', () => {
  it('accepts a name string', () => {
    expect(parseUpdateGroupBody({ name: 'New name' }).ok).toBe(true);
  });

  it('accepts avatarUrl: null alone, to clear it', () => {
    expect(parseUpdateGroupBody({ avatarUrl: null }).ok).toBe(true);
  });

  it('refuses a string avatarUrl — only avatarKey sets an avatar (QA-2, D-122)', () => {
    expect(parseUpdateGroupBody({ avatarUrl: 'https://evil.example.com/track.png' }).ok).toBe(false);
    expect(parseUpdateGroupBody({ avatarUrl: '' }).ok).toBe(false);
  });

  it('rejects a body with neither field', () => {
    expect(parseUpdateGroupBody({}).ok).toBe(false);
  });
});

describe('parseAddMemberBody', () => {
  it('accepts a non-empty userId', () => {
    expect(parseAddMemberBody({ userId: '00000000-0000-7000-8000-000000000002' }).ok).toBe(true);
  });

  it('rejects an empty userId', () => {
    expect(parseAddMemberBody({ userId: '' }).ok).toBe(false);
  });
});

describe('parseTransferOwnershipBody', () => {
  it('accepts a non-empty userId', () => {
    expect(parseTransferOwnershipBody({ userId: '00000000-0000-7000-8000-000000000002' }).ok).toBe(true);
  });

  it('rejects a missing userId', () => {
    expect(parseTransferOwnershipBody({}).ok).toBe(false);
  });
});

/**
 * A real uuid, because `chat.messages.client_msg_id` is `uuid not null` and the
 * schema now says so (T13). These literals used to read `'client-1'`, which the
 * boundary accepted and Postgres refused — every one of these tests passed
 * while the request they describe answered 500.
 */
const CLIENT_MSG_ID = '5d1c2d5a-6b7e-4f2a-9c3d-2f6b8a1e4c70';

describe('parseSendMessageBody', () => {
  it('accepts a text message with a clientMsgId', () => {
    const result = parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: CLIENT_MSG_ID });
    expect(result.ok).toBe(true);
  });

  it('carries replyToMessageId through and refuses one that is not a uuid (FR-5.7)', () => {
    const replyToMessageId = '0192f0c0-0000-7000-8000-000000000001';
    const ok = parseSendMessageBody({
      kind: 'text',
      body: 'hi',
      clientMsgId: CLIENT_MSG_ID,
      replyToMessageId,
    });
    expect(ok.ok && ok.value.replyToMessageId).toBe(replyToMessageId);
    const bad = parseSendMessageBody({
      kind: 'text',
      body: 'hi',
      clientMsgId: CLIENT_MSG_ID,
      replyToMessageId: 'x',
    });
    expect(bad.ok).toBe(false);
  });

  it('rejects an unknown kind', () => {
    expect(parseSendMessageBody({ kind: 'gif', body: 'hi', clientMsgId: CLIENT_MSG_ID }).ok).toBe(false);
  });

  it('rejects a missing clientMsgId', () => {
    expect(parseSendMessageBody({ kind: 'text', body: 'hi' }).ok).toBe(false);
  });

  it('rejects a clientMsgId that is not a uuid — the column is `uuid not null` (T13)', () => {
    // The whole point of the change: this used to parse, and the 400 it should
    // have been arrived as a 500 from the driver instead, carrying the INSERT.
    expect(parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: 'client-1' }).ok).toBe(false);
    expect(parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: 'conv-1-7' }).ok).toBe(false);
  });

  it('accepts a media block on an image message and carries it through — shape only, no business check here', () => {
    const result = parseSendMessageBody({
      kind: 'image',
      body: '',
      clientMsgId: CLIENT_MSG_ID,
      media: { key: 'uploads/user-1/abc', contentType: 'image/png', sizeBytes: 1024 },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.media).toEqual({
        key: 'uploads/user-1/abc',
        contentType: 'image/png',
        sizeBytes: 1024,
      });
    }
  });

  it('FR-5.14: carries audio kind, durationMs and peaks through; the 40..64 rule is the domain rule, not the parser', () => {
    const peaks = Array.from({ length: 48 }, (_, i) => i);
    const result = parseSendMessageBody({
      kind: 'audio',
      body: '',
      clientMsgId: CLIENT_MSG_ID,
      media: {
        key: 'uploads/user-1/abc',
        contentType: 'audio/webm',
        sizeBytes: 5000,
        durationMs: 3000,
        peaks,
      },
    });
    expect(result.ok && result.value.media).toEqual({
      key: 'uploads/user-1/abc',
      contentType: 'audio/webm',
      sizeBytes: 5000,
      durationMs: 3000,
      peaks,
    });
    const huge = parseSendMessageBody({
      kind: 'audio',
      body: '',
      clientMsgId: CLIENT_MSG_ID,
      media: {
        key: 'k',
        contentType: 'audio/webm',
        sizeBytes: 1,
        peaks: Array.from({ length: 5000 }, () => 1),
      },
    });
    expect(huge.ok).toBe(false);
  });

  it('leaves media undefined when the body has none — the existing text case must keep working', () => {
    const result = parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: CLIENT_MSG_ID });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.media).toBeUndefined();
  });
});

describe('parseHistoryQuery', () => {
  it('defaults limit to 50 and before to undefined', () => {
    const result = parseHistoryQuery({});
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.limit).toBe(50);
      expect(result.value.before).toBeUndefined();
    }
  });

  it('coerces a string before and limit to numbers', () => {
    const result = parseHistoryQuery({ before: '42', limit: '10' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ before: 42, limit: 10 });
  });

  it('rejects a limit above 100', () => {
    expect(parseHistoryQuery({ limit: '101' }).ok).toBe(false);
  });

  it('rejects a limit below 1', () => {
    expect(parseHistoryQuery({ limit: '0' }).ok).toBe(false);
  });

  it('rejects a non-positive before — never an offset', () => {
    expect(parseHistoryQuery({ before: '0' }).ok).toBe(false);
    expect(parseHistoryQuery({ before: '-1' }).ok).toBe(false);
  });
});

/**
 * T9 — the shape of `PUT …/reactions`. The field is `code`, and it is
 * `SetReactionRequest` in `contract/api/message.ts` that says so: this file
 * only checks that the schema still parses what that type describes.
 *
 * These are *shape* tests, matching the split the header of `request.ts`
 * explains — `sparkles` parses fine here and is refused by
 * `domain/reaction-code.ts`, which is where the vocabulary lives (D-105).
 */
describe('parseSetReactionBody', () => {
  it('accepts a body carrying `code`', () => {
    const result = parseSetReactionBody({ code: 'heart' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.code).toBe('heart');
  });

  it('rejects the old `reaction` spelling — the two sides now agree on one name', () => {
    expect(parseSetReactionBody({ reaction: 'heart' }).ok).toBe(false);
  });

  it('rejects an empty code, and a missing one', () => {
    expect(parseSetReactionBody({ code: '' }).ok).toBe(false);
    expect(parseSetReactionBody({}).ok).toBe(false);
  });

  it('leaves the vocabulary to the domain — an unknown code is a valid shape', () => {
    expect(parseSetReactionBody({ code: 'sparkles' }).ok).toBe(true);
  });

  it('parses to exactly the contract type the client builds', () => {
    const result = parseSetReactionBody({ code: 'laugh' });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const request: SetReactionRequest = result.value;
      expect(request).toEqual({ code: 'laugh' });
    }
  });
});

describe('ids and positions are shape-checked before any store sees them (W-14)', () => {
  it('rejects a non-UUID userId, memberId or clientMsgId as INVALID', () => {
    expect(parseCreateConversationBody({ kind: 'direct', userId: 'not-a-uuid' }).ok).toBe(false);
    expect(parseCreateConversationBody({ kind: 'group', name: 'G', memberIds: ['nope'] }).ok).toBe(false);
    expect(parseAddMemberBody({ userId: 'nope' }).ok).toBe(false);
    expect(parseTransferOwnershipBody({ userId: 'nope' }).ok).toBe(false);
    expect(parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: 'nope' }).ok).toBe(false);
  });

  it('rejects a history cursor past the safe-integer range', () => {
    expect(parseHistoryQuery({ before: '1e30' }).ok).toBe(false);
  });
});

describe('parseTranslateMessageBody & parseSummarizeConversationBody (FR-10.2, FR-10.3)', () => {
  const MSG_UUID = '01900000-0000-7000-8000-000000001001';
  const CONV_UUID = '01900000-0000-7000-8000-000000000001';

  it('parses valid TranslateMessageRequest with required conversationId and rejects missing conversationId', () => {
    const res = parseTranslateMessageBody({
      messageId: MSG_UUID,
      conversationId: CONV_UUID,
      targetLang: 'en',
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual({
        messageId: MSG_UUID,
        conversationId: CONV_UUID,
        targetLang: 'en',
      });
    }
    expect(parseTranslateMessageBody({ messageId: MSG_UUID, targetLang: 'en' }).ok).toBe(false);
  });

  it('rejects non-UUID messageId or conversationId and empty targetLang, while accepting unknown targetLang at shape layer', () => {
    expect(
      parseTranslateMessageBody({ messageId: 'not-a-uuid', conversationId: CONV_UUID, targetLang: 'en' }).ok,
    ).toBe(false);
    expect(
      parseTranslateMessageBody({ messageId: MSG_UUID, conversationId: 'not-a-uuid', targetLang: 'en' }).ok,
    ).toBe(false);
    expect(
      parseTranslateMessageBody({ messageId: MSG_UUID, conversationId: CONV_UUID, targetLang: '' }).ok,
    ).toBe(false);
    expect(
      parseTranslateMessageBody({ messageId: MSG_UUID, conversationId: CONV_UUID, targetLang: '   ' }).ok,
    ).toBe(false);
    expect(
      parseTranslateMessageBody({ messageId: MSG_UUID, conversationId: CONV_UUID, targetLang: 'ja' }).ok,
    ).toBe(true);
  });

  it('parses valid SummarizeConversationRequest and omits optional targetLang when absent', () => {
    const res = parseSummarizeConversationBody({ conversationId: CONV_UUID, fromSeq: 2, toSeq: 20 });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual({ conversationId: CONV_UUID, fromSeq: 2, toSeq: 20 });
      expect('targetLang' in res.value).toBe(false);
    }
  });

  it('rejects non-UUID conversationId or non-positive seq, while accepting unknown targetLang at shape layer', () => {
    expect(parseSummarizeConversationBody({ conversationId: 'bad', fromSeq: 1, toSeq: 5 }).ok).toBe(false);
    expect(parseSummarizeConversationBody({ conversationId: CONV_UUID, fromSeq: 0, toSeq: 5 }).ok).toBe(
      false,
    );
    expect(parseSummarizeConversationBody({ conversationId: CONV_UUID, fromSeq: 1.5, toSeq: 5 }).ok).toBe(
      false,
    );
    expect(
      parseSummarizeConversationBody({ conversationId: CONV_UUID, fromSeq: 1, toSeq: 5, targetLang: 'ja' })
        .ok,
    ).toBe(true);
    expect(
      parseSummarizeConversationBody({ conversationId: CONV_UUID, fromSeq: 1, toSeq: 5, targetLang: '' }).ok,
    ).toBe(false);
  });

  it('parses valid AskAiRequest and validates UUIDs at shape layer', () => {
    const res = parseAskAiBody({ messageId: MSG_UUID, conversationId: CONV_UUID });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value).toEqual({ messageId: MSG_UUID, conversationId: CONV_UUID });
      expect('targetLang' in res.value).toBe(false);
    }

    const withLang = parseAskAiBody({ messageId: MSG_UUID, conversationId: CONV_UUID, targetLang: 'en' });
    expect(withLang).toEqual({
      ok: true,
      value: { messageId: MSG_UUID, conversationId: CONV_UUID, targetLang: 'en' },
    });

    expect(parseAskAiBody({ messageId: 'bad', conversationId: CONV_UUID }).ok).toBe(false);
    expect(parseAskAiBody({ messageId: MSG_UUID, conversationId: 'bad' }).ok).toBe(false);
    expect(parseAskAiBody({ messageId: MSG_UUID, conversationId: CONV_UUID, targetLang: '   ' }).ok).toBe(
      false,
    );
  });
});
