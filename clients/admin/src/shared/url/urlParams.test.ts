import { describe, expect, it } from 'vitest';
import { onlyKeys, patchSearch } from './urlParams';

describe('patchSearch', () => {
  it('sets, replaces and removes keys, keeping the rest', () => {
    expect(patchSearch('?view=accounts&q=an', { q: 'binh', status: 'locked' })).toBe(
      '?view=accounts&q=binh&status=locked',
    );
    expect(patchSearch('?view=accounts&q=an', { q: null })).toBe('?view=accounts');
    expect(patchSearch('?q=an', { q: '' })).toBe('');
  });

  it('encodes values', () => {
    expect(patchSearch('', { q: 'a b&c' })).toBe('?q=a+b%26c');
  });
});

describe('onlyKeys', () => {
  it('drops the filters of the section being left', () => {
    expect(onlyKeys('?view=users&q=an&sort=name:asc', ['view'])).toBe('?view=users');
    expect(onlyKeys('?q=an', ['view'])).toBe('');
  });
});
