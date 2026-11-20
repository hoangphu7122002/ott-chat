import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createMessageKind } from '@chat/domain/message-kind.js';

describe('MessageKind', () => {
  it.each(['text', 'image', 'video', 'document', 'audio', 'poll'] as const)('accepts %s', (value) => {
    const result = createMessageKind(value);
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe(value);
  });

  it('rejects anything else', () => {
    expect(isErr(createMessageKind('voice'))).toBe(true);
    expect(isErr(createMessageKind(''))).toBe(true);
  });

  it('D-121 — refuses system: a stored kind, never a sendable one', () => {
    const result = createMessageKind('system');
    expect(isErr(result)).toBe(true);
    if (!result.ok) expect(result.error.message).toContain('system message');
  });
});
