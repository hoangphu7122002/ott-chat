import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createReactionCode } from '@chat/domain/reaction-code.js';

describe('ReactionCode', () => {
  it.each(['heart', 'like', 'haha', 'wow', 'sad', 'angry'] as const)('accepts %s', (value) => {
    const result = createReactionCode(value);
    expect(isOk(result)).toBe(true);
    if (result.ok) expect(result.value.value).toBe(value);
  });

  it('rejects an emoji character — the code is stored, never the character (FR-6.5)', () => {
    expect(isErr(createReactionCode('❤️'))).toBe(true);
  });

  it('rejects anything not on the list', () => {
    expect(isErr(createReactionCode('care'))).toBe(true);
    expect(isErr(createReactionCode(''))).toBe(true);
  });
});

describe('the reaction code set matches FR-6.5', () => {
  it('names the laughing reaction haha, not laugh — the code the web client sends', () => {
    expect(createReactionCode('haha').ok).toBe(true);
    expect(createReactionCode('laugh').ok).toBe(false);
  });
});
