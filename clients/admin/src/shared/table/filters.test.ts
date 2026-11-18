import { describe, expect, it } from 'vitest';
import { describeCount } from './count';
import { foldText, matchesText, oneOf } from './filters';

describe('foldText', () => {
  it('drops accents and case, including đ', () => {
    expect(foldText('Phạm Minh Đức')).toBe('pham minh duc');
  });
});

describe('matchesText', () => {
  it('matches an unaccented query against accented text', () => {
    expect(matchesText(['Phạm Minh Đức', 'duc.pham@example.test'], 'duc')).toBe(true);
  });

  it('needs every word, each in any field', () => {
    expect(matchesText(['Lê Hoàng Cường', 'cuong.le@example.test'], 'cuong hoang')).toBe(true);
    expect(matchesText(['Lê Hoàng Cường', 'cuong.le@example.test'], 'cuong tran')).toBe(false);
  });

  it('matches everything for an empty query, and tolerates null fields', () => {
    expect(matchesText([null, undefined], '   ')).toBe(true);
    expect(matchesText([null], 'x')).toBe(false);
  });
});

describe('oneOf', () => {
  it('returns only a listed value', () => {
    expect(oneOf('locked', ['active', 'locked'] as const)).toBe('locked');
    expect(oneOf('nope', ['active', 'locked'] as const)).toBeUndefined();
    expect(oneOf(null, ['active'] as const)).toBeUndefined();
  });
});

describe('describeCount', () => {
  const fmt = (n: number) => String(n);

  it('says "N+" while another page exists', () => {
    expect(describeCount(50, 50, true, false, fmt)).toEqual({
      key: 'table.totalMore',
      vars: { count: '50' },
    });
  });

  it('says the plain total on the last page', () => {
    expect(describeCount(12, 12, false, false, fmt)).toEqual({ key: 'table.total', vars: { count: '12' } });
  });

  it('says how many loaded rows match when filters hide some', () => {
    expect(describeCount(3, 50, true, true, fmt)).toEqual({
      key: 'table.matching',
      vars: { shown: '3', loaded: '50' },
    });
  });

  it('a filter that hides nothing is just the total', () => {
    expect(describeCount(12, 12, false, true, fmt).key).toBe('table.total');
  });
});
