import { describe, expect, it } from 'vitest';
import { PREVIEW_MAX_GRAPHEMES, oneLinePreview } from './preview';

describe('oneLinePreview', () => {
  it('leaves a short single-line preview untouched', () => {
    expect(oneLinePreview('Bình: đã gửi ảnh')).toBe('Bình: đã gửi ảnh');
  });

  it('collapses newlines, tabs and runs of spaces into single spaces and trims', () => {
    expect(oneLinePreview('  hello\n\nworld\t  again   ')).toBe('hello world again');
  });

  it('truncates past the cap with a single ellipsis, within the cap', () => {
    const out = oneLinePreview('a'.repeat(300), 10);
    expect(out).toBe(`${'a'.repeat(9)}…`);
    expect(Array.from(out)).toHaveLength(10);
  });

  it('keeps a string exactly at the cap whole', () => {
    expect(oneLinePreview('a'.repeat(10), 10)).toBe('a'.repeat(10));
  });

  it('does not leave a space before the ellipsis', () => {
    expect(oneLinePreview('abcd efghij', 6)).toBe('abcd…');
  });

  it('never cuts a decomposed Vietnamese letter from its tone mark', () => {
    // "ệ" as e + combining circumflex + combining dot below: three code points, one grapheme.
    const e = 'ệ';
    const out = oneLinePreview(`${e}${e}${e}${e}`, 3);
    expect(out).toBe(`${e}${e}…`);
  });

  it('never cuts an emoji in half', () => {
    const out = oneLinePreview('😀😀😀😀😀', 3);
    expect(out).toBe('😀😀…');
  });

  it('counts a family emoji (ZWJ sequence) as one grapheme', () => {
    const family = '👨‍👩‍👧';
    expect(oneLinePreview(`${family}${family}${family}`, 3)).toBe(`${family}${family}${family}`);
  });

  it('returns an empty string for blank input or a non-positive cap', () => {
    expect(oneLinePreview(' \n ')).toBe('');
    expect(oneLinePreview('abc', 0)).toBe('');
  });

  it('defaults to the server cap', () => {
    expect(PREVIEW_MAX_GRAPHEMES).toBe(120);
    expect(Array.from(oneLinePreview('x'.repeat(500)))).toHaveLength(PREVIEW_MAX_GRAPHEMES);
  });
});
