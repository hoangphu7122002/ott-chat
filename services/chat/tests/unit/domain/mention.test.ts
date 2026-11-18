import { describe, expect, it } from 'vitest';
import { createMentions, MAX_MENTIONS, mentionedUserIds } from '@chat/domain/mention.js';

const BODY = 'hi @An and @Bình!';
const AN = { userId: 'u-an', start: 3, length: 3 };
const BINH = { userId: 'u-binh', start: 11, length: 5 };

describe('createMentions (FR-5.13)', () => {
  it('accepts ranges that sit on an @ inside the body and returns them in order', () => {
    const result = createMentions(BODY, [BINH, AN]);
    expect(result).toEqual({ ok: true, value: [AN, BINH] });
  });

  it('accepts no mentions', () => {
    expect(createMentions(BODY, [])).toEqual({ ok: true, value: [] });
  });

  it('refuses a range that does not start at an @', () => {
    const result = createMentions(BODY, [{ userId: 'u', start: 4, length: 2 }]);
    expect(result.ok).toBe(false);
  });

  it('refuses a range that runs past the end of the body', () => {
    const result = createMentions(BODY, [{ userId: 'u', start: 11, length: 99 }]);
    expect(result.ok).toBe(false);
  });

  it('refuses a token shorter than "@x"', () => {
    const result = createMentions('a @ b', [{ userId: 'u', start: 2, length: 1 }]);
    expect(result.ok).toBe(false);
  });

  it('refuses a negative or fractional range', () => {
    expect(createMentions(BODY, [{ userId: 'u', start: -1, length: 3 }]).ok).toBe(false);
    expect(createMentions(BODY, [{ userId: 'u', start: 3.5, length: 3 }]).ok).toBe(false);
  });

  it('refuses overlapping ranges: one run of characters is one person', () => {
    const result = createMentions('@@abc', [
      { userId: 'a', start: 0, length: 3 },
      { userId: 'b', start: 1, length: 3 },
    ]);
    expect(result.ok).toBe(false);
  });

  it(`refuses more than ${MAX_MENTIONS} mentions`, () => {
    const body = '@x '.repeat(MAX_MENTIONS + 1);
    const many = Array.from({ length: MAX_MENTIONS + 1 }, (_, i) => ({
      userId: `u${i}`,
      start: i * 3,
      length: 2,
    }));
    expect(createMentions(body, many).ok).toBe(false);
  });
});

describe('mentionedUserIds', () => {
  it('lists each person once, in order of first appearance', () => {
    expect(mentionedUserIds([AN, BINH, { ...AN, start: 0 }])).toEqual(['u-an', 'u-binh']);
  });

  it('is empty for no mentions', () => {
    expect(mentionedUserIds(undefined)).toEqual([]);
  });
});
