import { describe, expect, it } from 'vitest';
import {
  BANNED_TERM_MAX_LENGTH,
  createBannedTerm,
  findBannedTerm,
  foldForMatching,
  type MatchableTerm,
} from '@chat/domain/banned-term.js';

const term = (raw: string): MatchableTerm => {
  const parsed = createBannedTerm(raw);
  if (!parsed.ok) throw new Error(parsed.error.message);
  return parsed.value;
};

describe('foldForMatching', () => {
  it('lower-cases, drops diacritics, reads đ as d and collapses whitespace', () => {
    expect(foldForMatching('  Địt   MẸ ')).toBe('dit me');
    expect(foldForMatching('Đm')).toBe('dm');
  });

  it('folds a decomposed spelling and a precomposed one to the same string', () => {
    expect(foldForMatching('mẹ')).toBe(foldForMatching('mẹ'));
  });
});

describe('createBannedTerm', () => {
  it('trims, collapses inner spaces and keeps what the admin typed as the display term', () => {
    expect(term('  Đồ   Khốn ')).toEqual({ term: 'Đồ Khốn', normalized: 'do khon' });
  });

  it('refuses a term shorter than 2 characters', () => {
    const result = createBannedTerm(' a ');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
  });

  it('accepts exactly 2 and exactly the maximum, refuses one more', () => {
    expect(createBannedTerm('đm').ok).toBe(true);
    expect(createBannedTerm('x'.repeat(BANNED_TERM_MAX_LENGTH)).ok).toBe(true);
    expect(createBannedTerm('x'.repeat(BANNED_TERM_MAX_LENGTH + 1)).ok).toBe(false);
  });

  it('counts characters, not UTF-16 units', () => {
    expect(createBannedTerm('😀'.repeat(BANNED_TERM_MAX_LENGTH)).ok).toBe(true);
  });

  it('refuses a term that is only combining marks (folds to nothing)', () => {
    expect(createBannedTerm('̣́').ok).toBe(false);
  });
});

describe('findBannedTerm', () => {
  const terms = [term('địt mẹ mày'), term('Scam'), term('đm')];

  it('is a case-insensitive substring match, and quotes the term as written', () => {
    expect(findBannedTerm('you are a SCAMMER', terms)).toBe('Scam');
  });

  it('matches without accents: a missing-accent spelling still hits', () => {
    expect(findBannedTerm('dit me may', terms)).toBe('địt mẹ mày');
  });

  it('matches with accents when the term was written without them', () => {
    expect(findBannedTerm('Địt mẹ mày đi', [term('dit me may')])).toBe('dit me may');
  });

  it('reads đm and dm as the same term, both ways', () => {
    expect(findBannedTerm('dm', terms)).toBe('đm');
    expect(findBannedTerm('Đm!', [term('dm')])).toBe('dm');
  });

  it('is not tripped by a separate spacing', () => {
    expect(findBannedTerm('địt   mẹ   mày', terms)).toBe('địt mẹ mày');
  });

  it('returns null for clean text and for an empty list', () => {
    expect(findBannedTerm('xin chào các bạn', terms)).toBeNull();
    expect(findBannedTerm('địt mẹ mày', [])).toBeNull();
  });

  it('first matching term wins, in list order', () => {
    expect(findBannedTerm('scam đm', terms)).toBe('Scam');
  });

  it('a removed rule is a deleted test: a term that is not in the list never matches', () => {
    expect(findBannedTerm('scam', [term('fraud')])).toBeNull();
  });
});
