import { describe, expect, it } from 'vitest';
import { extractFirstUrl } from './link-url';

describe('extractFirstUrl', () => {
  it('finds the first http(s) url', () => {
    expect(extractFirstUrl('see https://example.com/a and https://other.com')).toBe('https://example.com/a');
    expect(extractFirstUrl('HTTP://Example.com')).toBe('HTTP://Example.com');
  });

  it('is null without a link or with another scheme', () => {
    expect(extractFirstUrl('no link here')).toBeNull();
    expect(extractFirstUrl('ftp://example.com')).toBeNull();
    expect(extractFirstUrl('www.example.com')).toBeNull();
  });

  it('strips trailing sentence punctuation', () => {
    expect(extractFirstUrl('go to https://example.com/x.')).toBe('https://example.com/x');
    expect(extractFirstUrl('(https://example.com/x), ok?')).toBe('https://example.com/x');
    expect(extractFirstUrl('"https://example.com/x"!')).toBe('https://example.com/x');
  });

  it('keeps balanced parentheses', () => {
    expect(extractFirstUrl('https://en.wikipedia.org/wiki/Foo_(bar)')).toBe(
      'https://en.wikipedia.org/wiki/Foo_(bar)',
    );
  });

  it('ignores a url longer than 2048 characters', () => {
    expect(extractFirstUrl(`https://example.com/${'a'.repeat(2048)}`)).toBeNull();
    expect(extractFirstUrl(`https://example.com/${'a'.repeat(2000)}`)).not.toBeNull();
  });

  it('is null when nothing parseable remains', () => {
    expect(extractFirstUrl('https://')).toBeNull();
  });
});
