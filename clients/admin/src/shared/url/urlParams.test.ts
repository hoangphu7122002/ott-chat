import { describe, expect, it } from 'vitest';
import { patchSearch, readChoice } from './urlParams';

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

  it('switching section starts from an empty query, dropping the old filters', () => {
    expect(patchSearch('', { view: 'users' })).toBe('?view=users');
  });
});

describe('readChoice', () => {
  const allowed = ['dashboard', 'users', 'accounts'] as const;

  it('reads a listed value', () => {
    expect(readChoice('?view=accounts&q=an', 'view', allowed, 'dashboard')).toBe('accounts');
  });

  it('falls back on a missing or unknown value', () => {
    expect(readChoice('', 'view', allowed, 'dashboard')).toBe('dashboard');
    expect(readChoice('?view=billing', 'view', allowed, 'dashboard')).toBe('dashboard');
  });
});
