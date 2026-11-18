// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/chat/model/emoji.test.ts
import { describe, expect, it } from 'vitest';
import { emojiOnlyCount, emojiSizeClass } from '@web/modules/chat/model/emoji';

describe('emojiOnlyCount', () => {
  it('counts one to three emoji', () => {
    expect(emojiOnlyCount('😂')).toBe(1);
    expect(emojiOnlyCount('👍👍')).toBe(2);
    expect(emojiOnlyCount('😂😂😂')).toBe(3);
  });

  it('counts a multi-codepoint emoji as ONE (that is what the segmenter is for)', () => {
    expect(emojiOnlyCount('👨‍👩‍👧')).toBe(1); // family, ZWJ sequence
    expect(emojiOnlyCount('👍🏽')).toBe(1); // skin tone modifier
    expect(emojiOnlyCount('❤️')).toBe(1); // text heart + variation selector
    expect(emojiOnlyCount('🇻🇳')).toBe(1); // flag = two regional indicators
    expect(emojiOnlyCount('👨‍👩‍👧👍🏽🇻🇳')).toBe(3);
  });

  it('ignores whitespace around and between emoji', () => {
    expect(emojiOnlyCount('  😂  ')).toBe(1);
    expect(emojiOnlyCount('👍 👍\n👍')).toBe(3);
  });

  it('is 0 for four or more — that is a message, not a sticker', () => {
    expect(emojiOnlyCount('😂😂😂😂')).toBe(0);
    expect(emojiOnlyCount('👍 👍 👍 👍')).toBe(0);
  });

  it('is 0 as soon as any text is mixed in', () => {
    expect(emojiOnlyCount('ok 👍')).toBe(0);
    expect(emojiOnlyCount('👍 ok')).toBe(0);
    expect(emojiOnlyCount('Mình đi được nhé 👍')).toBe(0);
    expect(emojiOnlyCount('1')).toBe(0);
    expect(emojiOnlyCount('😂!')).toBe(0);
  });

  it('is 0 for empty and blank bodies', () => {
    expect(emojiOnlyCount('')).toBe(0);
    expect(emojiOnlyCount('   \n ')).toBe(0);
  });

  it('does not mistake symbols that are only text-presentation pictographs for emoji', () => {
    expect(emojiOnlyCount('©')).toBe(0);
    expect(emojiOnlyCount('™')).toBe(0);
    expect(emojiOnlyCount('®')).toBe(0);
    // ...but with the emoji variation selector they are asked for as emoji.
    expect(emojiOnlyCount('©️')).toBe(1);
  });
});

describe('emojiSizeClass', () => {
  it('is 32px for one and 28px for two or three', () => {
    expect(emojiSizeClass(1)).toBe('text-emoji-lg');
    expect(emojiSizeClass(2)).toBe('text-emoji');
    expect(emojiSizeClass(3)).toBe('text-emoji');
  });
});
