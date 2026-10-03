import { describe, expect, it } from 'vitest';
import { isLocale, localeFromLanguageTag, resolveInitialLocale } from './locale';

describe('localeFromLanguageTag', () => {
  it('reads the primary subtag', () => {
    expect(localeFromLanguageTag('en-GB')).toBe('en');
    expect(localeFromLanguageTag('vi-VN')).toBe('vi');
    expect(localeFromLanguageTag('VI')).toBe('vi');
  });

  it('answers null for a language we have no catalogue for', () => {
    expect(localeFromLanguageTag('fr-FR')).toBeNull();
    expect(localeFromLanguageTag('')).toBeNull();
    expect(localeFromLanguageTag(null)).toBeNull();
  });
});

describe('isLocale', () => {
  it('rejects anything that is not one of the two', () => {
    expect(isLocale('en')).toBe(true);
    expect(isLocale('vi')).toBe(true);
    expect(isLocale('en-US')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
  });
});

describe('resolveInitialLocale', () => {
  it('a stored choice outranks every browser signal', () => {
    expect(resolveInitialLocale('en', ['vi-VN', 'vi'])).toBe('en');
    expect(resolveInitialLocale('vi', ['en-US'])).toBe('vi');
  });

  it('ignores a stored value that is not a locale', () => {
    expect(resolveInitialLocale('klingon', ['en-US'])).toBe('en');
  });

  it('takes the first browser preference it has a catalogue for', () => {
    expect(resolveInitialLocale(null, ['fr-FR', 'en-GB', 'vi'])).toBe('en');
  });

  it('defaults to Vietnamese, never to English', () => {
    // This app targets Vietnamese students; English would be the wrong guess.
    expect(resolveInitialLocale(null, ['fr-FR', 'de'])).toBe('vi');
    expect(resolveInitialLocale(null, [])).toBe('vi');
    expect(resolveInitialLocale(undefined)).toBe('vi');
  });
});
