import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIMITS,
  classifyTermError,
  cleanTerm,
  customCount,
  filterTerms,
  foldTerm,
  isLocked,
  validateTerm,
} from './terms';

const row = (id: string, term: string, builtin = false) => ({ id, term, builtin });

describe('foldTerm', () => {
  it('lower-cases, drops accents, reads đ as d and collapses spaces', () => {
    expect(foldTerm('  Địt   MẸ ')).toBe('dit me');
    expect(foldTerm('ĐM')).toBe('dm');
  });
});

describe('cleanTerm', () => {
  it('trims and collapses inner whitespace, keeping case and accents', () => {
    expect(cleanTerm('  Đồ   Khốn ')).toBe('Đồ Khốn');
  });
});

describe('validateTerm', () => {
  const items = [row('builtin:scam', 'scam', true), row('a', 'Đồ khốn'), row('b', 'mất dạy')];

  it('accepts a good term, cleaned', () => {
    expect(validateTerm('  vô   học ', items, DEFAULT_LIMITS)).toEqual({ term: 'vô học' });
  });

  it('refuses too short and too long (counting characters, not code units)', () => {
    expect(validateTerm(' a ', items, DEFAULT_LIMITS)).toEqual({ error: 'tooShort' });
    expect(validateTerm('x'.repeat(51), items, DEFAULT_LIMITS)).toEqual({ error: 'tooLong' });
    expect(validateTerm('😀'.repeat(50), items, DEFAULT_LIMITS)).toEqual({ term: '😀'.repeat(50) });
  });

  it('refuses a duplicate ignoring case and accents, and a built-in term', () => {
    expect(validateTerm('DO KHON', items, DEFAULT_LIMITS)).toEqual({ error: 'duplicate' });
    expect(validateTerm('Scam', items, DEFAULT_LIMITS)).toEqual({ error: 'duplicate' });
  });

  it('a rename may keep its own folded form (a case or accent fix), but not take another term’s', () => {
    expect(validateTerm('Mất Dạy', items, DEFAULT_LIMITS, 'b')).toEqual({ term: 'Mất Dạy' });
    expect(validateTerm('mat day', items, DEFAULT_LIMITS, 'a')).toEqual({ error: 'duplicate' });
  });

  it('refuses the term past the limit, but built-in rows do not count against it', () => {
    const limits = { ...DEFAULT_LIMITS, maxTerms: 2 };
    expect(validateTerm('một từ', items, limits)).toEqual({ error: 'full' });
    expect(validateTerm('một từ', items, { ...limits, maxTerms: 3 })).toEqual({ term: 'một từ' });
  });
});

describe('isLocked and customCount', () => {
  it('a built-in row is locked, an editable one is not', () => {
    expect(isLocked({ builtin: true })).toBe(true);
    expect(isLocked({ builtin: false })).toBe(false);
  });

  it('counts only the editable rows', () => {
    expect(customCount([row('x', 'a1', true), row('y', 'b2'), row('z', 'c3')])).toBe(2);
  });
});

describe('filterTerms', () => {
  const items = [row('1', 'Địt mẹ mày'), row('2', 'scam'), row('3', 'khốn nạn')];

  it('finds a term by a fragment, ignoring case and accents', () => {
    expect(filterTerms(items, 'DIT').map((i) => i.id)).toEqual(['1']);
    expect(filterTerms(items, 'khon').map((i) => i.id)).toEqual(['3']);
  });

  it('an empty query keeps every row; no match is empty', () => {
    expect(filterTerms(items, '  ')).toHaveLength(3);
    expect(filterTerms(items, 'zzz')).toEqual([]);
  });
});

describe('classifyTermError', () => {
  it.each([
    [400, 'invalid'],
    [409, 'duplicate'],
    [404, 'notFound'],
    [403, 'forbidden'],
    [429, 'rateLimited'],
    [500, 'generic'],
    [undefined, 'generic'],
  ] as const)('status %s is %s', (status, kind) => {
    expect(classifyTermError({ code: 'X', message: 'm', ...(status === undefined ? {} : { status }) })).toBe(
      kind,
    );
  });
});
