import { describe, expect, it } from 'vitest';
import { findTier1Term } from '@moderation/contract/policy.js';
import { findTier2Term } from '@moderation/domain/banned-terms.js';

/**
 * Both tiers are tested here, in one file, because the thing most likely to go
 * wrong about them is the *relationship*: a term drifting into both lists, or
 * out of both. Neither is visible from a test that only ever sees one half.
 */
describe('findTier1Term — the synchronous tier chat runs inline', () => {
  it('returns null for text with no banned term', () => {
    expect(findTier1Term('hey, are we still on for lunch?')).toBeNull();
  });

  it('returns the matched term, case-insensitively', () => {
    expect(findTier1Term('you are an IDIOT')).toBe('idiot');
  });

  it('matches a term embedded in a longer message', () => {
    expect(findTier1Term('honestly this scam is obvious')).toBe('scam');
  });

  it('does not know the terms that belong to tier 2 only', () => {
    // If this starts failing, someone has copied a term into both lists and
    // the asynchronous tier has quietly stopped being a net for anything.
    expect(findTier1Term('what a load of rubbish')).toBeNull();
  });
});

describe('findTier2Term — what only the consumer knows', () => {
  it('returns null for text with no banned term', () => {
    expect(findTier2Term('hey, are we still on for lunch?')).toBeNull();
  });

  it('returns the matched term, case-insensitively', () => {
    expect(findTier2Term('this is FRAUD')).toBe('fraud');
  });

  it('does not repeat tier 1 — the two lists are disjoint by construction', () => {
    // Tier 2 is checked *after* tier 1 in `moderateMessage`, so a duplicate
    // here would be dead code rather than a bug. It is asserted anyway,
    // because dead code that looks like a safety net is worse than neither.
    expect(findTier2Term('you are an idiot')).toBeNull();
  });
});
