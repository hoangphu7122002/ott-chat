import { describe, expect, it } from 'vitest';
import { findBannedTerm } from '@moderation/domain/banned-terms.js';

describe('findBannedTerm', () => {
  it('returns null for text with no banned term', () => {
    expect(findBannedTerm('hey, are we still on for lunch?')).toBeNull();
  });

  it('returns the matched term when text contains one, case-insensitively', () => {
    expect(findBannedTerm('you are an IDIOT')).toBe('idiot');
  });

  it('matches a banned term embedded in a longer message', () => {
    expect(findBannedTerm('honestly this scam is obvious')).toBe('scam');
  });
});
