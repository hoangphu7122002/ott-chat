import { describe, expect, it } from 'vitest';
import {
  parseAddMemberBody,
  parseCreateConversationBody,
  parseHistoryQuery,
  parseSendMessageBody,
  parseSetReactionBody,
  parseTransferOwnershipBody,
  parseUpdateGroupBody,
} from '@chat/adapters/inbound/http/translate/request.js';

describe('parseCreateConversationBody', () => {
  it('accepts a direct request', () => {
    const result = parseCreateConversationBody({ kind: 'direct', userId: 'user-2' });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.kind === 'direct') expect(result.value.userId).toBe('user-2');
  });

  it('accepts a group request', () => {
    const result = parseCreateConversationBody({
      kind: 'group',
      name: 'Study Group',
      memberIds: ['user-2', 'user-3'],
    });
    expect(result.ok).toBe(true);
    if (result.ok && result.value.kind === 'group')
      expect(result.value.memberIds).toEqual(['user-2', 'user-3']);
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

  it('accepts an avatarUrl alone, including null to clear it', () => {
    expect(parseUpdateGroupBody({ avatarUrl: 'https://example.com/a.png' }).ok).toBe(true);
    expect(parseUpdateGroupBody({ avatarUrl: null }).ok).toBe(true);
  });

  it('rejects a body with neither field', () => {
    expect(parseUpdateGroupBody({}).ok).toBe(false);
  });
});

describe('parseAddMemberBody', () => {
  it('accepts a non-empty userId', () => {
    expect(parseAddMemberBody({ userId: 'user-2' }).ok).toBe(true);
  });

  it('rejects an empty userId', () => {
    expect(parseAddMemberBody({ userId: '' }).ok).toBe(false);
  });
});

describe('parseTransferOwnershipBody', () => {
  it('accepts a non-empty userId', () => {
    expect(parseTransferOwnershipBody({ userId: 'user-2' }).ok).toBe(true);
  });

  it('rejects a missing userId', () => {
    expect(parseTransferOwnershipBody({}).ok).toBe(false);
  });
});

describe('parseSendMessageBody', () => {
  it('accepts a text message with a clientMsgId', () => {
    const result = parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: 'client-1' });
    expect(result.ok).toBe(true);
  });

  it('rejects an unknown kind', () => {
    expect(parseSendMessageBody({ kind: 'gif', body: 'hi', clientMsgId: 'client-1' }).ok).toBe(false);
  });

  it('rejects a missing clientMsgId', () => {
    expect(parseSendMessageBody({ kind: 'text', body: 'hi' }).ok).toBe(false);
  });

  it('accepts a media block on an image message and carries it through — shape only, no business check here', () => {
    const result = parseSendMessageBody({
      kind: 'image',
      body: '',
      clientMsgId: 'client-1',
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

  it('leaves media undefined when the body has none — the existing text case must keep working', () => {
    const result = parseSendMessageBody({ kind: 'text', body: 'hi', clientMsgId: 'client-1' });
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

describe('parseSetReactionBody (FR-5.5)', () => {
  it('accepts the SetReactionRequest shape the client sends', () => {
    const result = parseSetReactionBody({ code: 'heart' });
    expect(result.ok && result.value.code).toBe('heart');
  });

  it('rejects a body without code', () => {
    expect(parseSetReactionBody({ reaction: 'heart' }).ok).toBe(false);
  });
});
