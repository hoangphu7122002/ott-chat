import { describe, expect, it } from 'vitest';
import { DEFAULT_TOKEN_BYTES, looksLikeUrlToken, MIN_TOKEN_BYTES, randomUrlToken } from '@ott/kernel';

describe('randomUrlToken', () => {
  it('is URL-safe base64 of the requested length with no padding', () => {
    const token = randomUrlToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(token).toHaveLength(Math.ceil((DEFAULT_TOKEN_BYTES * 4) / 3));
  });

  it('does not repeat across many draws (at least 128 bits of entropy)', () => {
    const seen = new Set(Array.from({ length: 2000 }, () => randomUrlToken()));
    expect(seen.size).toBe(2000);
  });

  it('refuses fewer than 128 bits', () => {
    expect(() => randomUrlToken(MIN_TOKEN_BYTES - 1)).toThrow(RangeError);
    expect(() => randomUrlToken(MIN_TOKEN_BYTES)).not.toThrow();
  });

  it('uses every position of the alphabet (no truncated bits)', () => {
    const chars = new Set(Array.from({ length: 400 }, () => randomUrlToken(48)).join(''));
    expect(chars.size).toBe(64);
  });
});

describe('looksLikeUrlToken', () => {
  it('accepts an issued token and rejects anything else', () => {
    expect(looksLikeUrlToken(randomUrlToken())).toBe(true);
    for (const bad of [
      '',
      'short',
      'a'.repeat(65),
      'has space ' + 'a'.repeat(20),
      'x'.repeat(21) + '/',
      42,
      null,
    ]) {
      expect(looksLikeUrlToken(bad)).toBe(false);
    }
  });
});
