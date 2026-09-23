import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createConversationKind } from '@chat/domain/conversation-kind.js';

describe('ConversationKind', () => {
  it('accepts "direct"', () => {
    const result = createConversationKind('direct');
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe('direct');
  });

  it('accepts "group"', () => {
    const result = createConversationKind('group');
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe('group');
  });

  it('rejects anything else', () => {
    expect(isErr(createConversationKind('channel'))).toBe(true);
    expect(isErr(createConversationKind(''))).toBe(true);
  });
});
