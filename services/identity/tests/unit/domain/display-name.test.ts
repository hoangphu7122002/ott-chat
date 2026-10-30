import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createDisplayName, isValidDisplayName } from '@identity/domain/display-name.js';

describe('DisplayName', () => {
  it('trims surrounding whitespace and preserves Vietnamese diacritics', () => {
    const result = createDisplayName('  Nguyễn Đắc Hoàng Phú  ');
    expect(isOk(result)).toBe(true);
    if (result.ok) {
      expect(result.value.value).toBe('Nguyễn Đắc Hoàng Phú');
    }
  });

  it('rejects an empty name', () => {
    expect(isErr(createDisplayName(''))).toBe(true);
    expect(isErr(createDisplayName('   '))).toBe(true);
    expect(isValidDisplayName('   ')).toBe(false);
  });

  it('accepts exactly 50 characters after trimming', () => {
    const name = 'a'.repeat(50);
    expect(isOk(createDisplayName(name))).toBe(true);
  });

  it('rejects more than 50 characters after trimming', () => {
    const name = 'a'.repeat(51);
    expect(isErr(createDisplayName(name))).toBe(true);
  });

  it('rejects control characters', () => {
    expect(isErr(createDisplayName('Alice\u0000Bob'))).toBe(true);
    expect(isErr(createDisplayName('Alice\nBob'))).toBe(true);
  });
});
