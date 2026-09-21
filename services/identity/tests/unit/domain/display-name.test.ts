import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import { createDisplayName } from '../../../internal/domain/display-name.js';

describe('DisplayName', () => {
  it('trims surrounding whitespace', () => {
    const result = createDisplayName('  Alice  ');
    expect(isOk(result)).toBe(true);
    if (isOk(result)) {
      expect(result.value.value).toBe('Alice');
    }
  });

  it('rejects an empty name', () => {
    expect(isErr(createDisplayName(''))).toBe(true);
    expect(isErr(createDisplayName('   '))).toBe(true);
  });

  it('accepts exactly 50 characters after trimming', () => {
    const name = 'a'.repeat(50);
    expect(isOk(createDisplayName(name))).toBe(true);
  });

  it('rejects more than 50 characters after trimming', () => {
    const name = 'a'.repeat(51);
    expect(isErr(createDisplayName(name))).toBe(true);
  });
});
