import { describe, expect, it } from 'vitest';
import { en } from './en';
import { vi } from './vi';
import { interpolate, translate } from './translate';

describe('interpolate', () => {
  it('replaces {name}, everywhere it appears', () => {
    expect(interpolate('{a} and {a}', { a: 1 })).toBe('1 and 1');
  });

  it('leaves a placeholder with no variable visible', () => {
    expect(interpolate('{count} users', {})).toBe('{count} users');
  });

  it('does not substitute inherited properties', () => {
    expect(interpolate('{toString}', {})).toBe('{toString}');
  });
});

describe('catalogues', () => {
  it('translate reads the catalogue it is handed', () => {
    expect(translate(en, 'nav.dashboard')).toBe('Dashboard');
    expect(translate(vi, 'nav.dashboard')).toBe('Tổng quan');
  });

  it('vi has exactly the keys en has, and no key is empty', () => {
    expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
    for (const catalogue of [en, vi]) {
      for (const value of Object.values(catalogue)) expect(value.trim()).not.toBe('');
    }
  });

  it('every {placeholder} in en is present in vi', () => {
    const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(names(vi[key]), key).toEqual(names(en[key]));
    }
  });
});
