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

  it('is a case-insensitive whole-word match, and quotes the term as written', () => {
    expect(findBannedTerm('you are a SCAM', terms)).toBe('Scam');
    expect(findBannedTerm('scam, scam, scam', terms)).toBe('Scam');
  });

  it('a one-word term is a whole word: scammer and scampi are not scam', () => {
    expect(findBannedTerm('you are a SCAMMER', terms)).toBeNull();
    expect(findBannedTerm('scampi for dinner', terms)).toBeNull();
  });

  it('matches without accents: a missing-accent spelling of a phrase still hits', () => {
    expect(findBannedTerm('dit me may', terms)).toBe('địt mẹ mày');
    expect(findBannedTerm('DIT ME MAY!!', terms)).toBe('địt mẹ mày');
  });

  it('matches with accents, any case, when the term was written without them', () => {
    expect(findBannedTerm('Địt mẹ mày đi', [term('dit me may')])).toBe('dit me may');
    expect(findBannedTerm('ĐỊT MẸ MÀY', [term('dit me may')])).toBe('dit me may');
  });

  it('matches through punctuation, newlines and extra spacing', () => {
    expect(findBannedTerm('địt   mẹ   mày', terms)).toBe('địt mẹ mày');
    expect(findBannedTerm('địt, mẹ... mày!', terms)).toBe('địt mẹ mày');
    expect(findBannedTerm('"địt\nmẹ mày"', terms)).toBe('địt mẹ mày');
    expect(findBannedTerm('(scam)', terms)).toBe('Scam');
  });

  it('reads đm and dm as the same term, both ways, as a whole word', () => {
    expect(findBannedTerm('dm', terms)).toBe('đm');
    expect(findBannedTerm('Đm!', [term('dm')])).toBe('dm');
    expect(findBannedTerm('admin', terms)).toBeNull();
    expect(findBannedTerm('adm đmx', terms)).toBeNull();
  });

  it('a decomposed spelling in the text matches a precomposed term', () => {
    expect(findBannedTerm('địt mẹ mày'.normalize('NFD'), terms)).toBe('địt mẹ mày');
  });

  it('returns null for clean text, empty text and an empty list', () => {
    expect(findBannedTerm('xin chào các bạn', terms)).toBeNull();
    expect(findBannedTerm('', terms)).toBeNull();
    expect(findBannedTerm('địt mẹ mày', [])).toBeNull();
  });

  it('first matching term wins, in list order', () => {
    expect(findBannedTerm('scam đm', terms)).toBe('Scam');
  });

  it('a removed rule is a deleted test: a term that is not in the list never matches', () => {
    expect(findBannedTerm('scam', [term('fraud')])).toBeNull();
  });

  it('a one-word term keeps its accents: chó (dog) is not cho (give)', () => {
    expect(findBannedTerm('mỗi tháng cho tôi 5 triệu', [term('chó')])).toBeNull();
    expect(findBannedTerm('con chó này', [term('chó')])).toBe('chó');
    expect(findBannedTerm('con CHÓ!', [term('chó')])).toBe('chó');
  });

  it('a phrase must align with whole words, never the middle of one', () => {
    expect(findBannedTerm('xdit me mayo', [term('dit me may')])).toBeNull();
    expect(findBannedTerm('mày địt mẹ', terms)).toBeNull();
  });

  describe('the QA false positives (the seeded Vietnamese terms)', () => {
    const seeded = [
      term('đồ khốn'),
      term('lũ khốn'),
      term('đụ má'),
      term('đụ mẹ'),
      term('thằng khốn'),
      term('địt mẹ mày'),
    ];

    it.each([
      'vì lý do không có tiền',
      'đó không phải việc của tôi',
      'lý do không rõ',
      'lũ không biết',
      'thằng không biết',
      'edit meeting notes',
      'please edit me may',
      'địt',
    ])('does not block %j', (text) => {
      expect(findBannedTerm(text, seeded.slice(0, 2))).toBeNull();
      expect(findBannedTerm(text, [seeded[4]!, seeded[5]!])).toBeNull();
    });

    it("'edit meeting' is not 'dit me', with or without a longer seed", () => {
      expect(findBannedTerm('edit meeting', [term('dit me')])).toBeNull();
      expect(findBannedTerm('credit mealtime', [term('dit me')])).toBeNull();
      expect(findBannedTerm('đụ má', seeded)).toBe('đụ má');
    });

    it.each([
      ['mày là đồ khốn', 'đồ khốn'],
      ['MÀY LÀ ĐỒ KHỐN!', 'đồ khốn'],
      ['may la do khon', 'đồ khốn'],
      ['Đúng là lũ khốn.', 'lũ khốn'],
      ['dung la lu khon', 'lũ khốn'],
      ['đụ má nó', 'đụ má'],
      ['du ma no', 'đụ má'],
      ['đụ mẹ mày', 'đụ mẹ'],
      ['du me may', 'đụ mẹ'],
      ['thằng khốn nạn', 'thằng khốn'],
      ['Địt mẹ mày', 'địt mẹ mày'],
    ])('still blocks %j with the term %j', (text, expected) => {
      expect(findBannedTerm(text, seeded)).toBe(expected);
    });
  });
});
