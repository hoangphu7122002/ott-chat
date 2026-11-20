import { describe, expect, it } from 'vitest';
import { CONTENT_KIND_LABEL_KEYS, describeReactionCode, shortenCode } from './labels';
import { en } from '@admin/shared/i18n';

describe('the label catalogue keys', () => {
  it('every key it names exists in the catalogue', () => {
    // These are `MessageKey`s by type, but the type cannot see a key that was
    // added here and never added to `en.ts`/`vi.ts` in the same edit — that is
    // a compile error in the other direction only.
    const keys = [...Object.values(CONTENT_KIND_LABEL_KEYS), 'stats.reaction.heart'];
    expect(keys.filter((key) => !(key in en))).toEqual([]);
  });

  it('covers every bucket `ContentKindDto` declares', () => {
    expect(Object.keys(CONTENT_KIND_LABEL_KEYS).sort()).toEqual([
      'audio',
      'document',
      'image',
      'poll',
      'reaction',
      'text',
      'video',
    ]);
  });
});

describe('describeReactionCode', () => {
  it('names a code this build knows', () => {
    expect(describeReactionCode('heart')).toEqual({
      key: 'stats.reaction.heart',
      fallback: 'heart',
      isKnown: true,
    });
  });

  it('says so, rather than guessing, for a code it does not', () => {
    const described = describeReactionCode('heart-01a0e446-cda7-769f-b003-b174e6227fae');

    expect(described.key).toBeUndefined();
    expect(described.isKnown).toBe(false);
  });
});

describe('shortenCode', () => {
  it('keeps the end, because that is what distinguishes the real ones', () => {
    // The eight codes the qa suite writes share their first thirteen
    // characters. Any head-truncation renders all eight identically.
    const codes = [
      'heart-01a0e446-cda7-769f-b003-b174e6227fae',
      'heart-01a0e447-c638-76a8-8cc0-138715cd2c4b',
      'heart-01a0e45f-58c1-79b6-8c48-88c2d2cb6085',
    ];
    const shortened = codes.map((code) => shortenCode(code));

    expect(shortened).toEqual(['…227fae', '…cd2c4b', '…cb6085']);
    expect(new Set(shortened).size).toBe(codes.length);
  });

  it('leaves a code that already fits exactly as it is — no ellipsis on `heart`', () => {
    expect(shortenCode('heart')).toBe('heart');
    expect(shortenCode('angry')).toBe('angry');
  });
});
