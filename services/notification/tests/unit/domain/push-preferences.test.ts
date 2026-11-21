import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PUSH_PREFERENCES,
  mergePushPreferences,
  parsePushPreferencesPatch,
  wantsPush,
} from '@notification/domain/push-preferences.js';

// D-193, FR-8.7
describe('DEFAULT_PUSH_PREFERENCES', () => {
  it('has message, mention and social on, reaction off and the text shown', () => {
    expect(DEFAULT_PUSH_PREFERENCES).toEqual({
      message: true,
      mention: true,
      social: true,
      reaction: false,
      hideContent: false,
    });
  });
});

describe('parsePushPreferencesPatch', () => {
  it('accepts one to five known keys with boolean values', () => {
    expect(parsePushPreferencesPatch({ reaction: true })).toEqual({ ok: true, value: { reaction: true } });
    const all = { message: false, mention: false, social: false, reaction: true, hideContent: true };
    expect(parsePushPreferencesPatch(all)).toEqual({ ok: true, value: all });
  });

  it.each([
    ['null', null],
    ['a string', 'x'],
    ['an array', [true]],
    ['an empty object', {}],
    ['an unknown key', { reactions: true }],
    ['a prototype key', JSON.parse('{"__proto__": true}') as unknown],
    ['a non-boolean', { message: 1 }],
    ['a null value', { message: null }],
  ])('refuses %s', (_name, body) => {
    const result = parsePushPreferencesPatch(body);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
  });
});

describe('mergePushPreferences', () => {
  it('changes what the patch names and keeps the rest', () => {
    expect(mergePushPreferences(DEFAULT_PUSH_PREFERENCES, { reaction: true, message: false })).toEqual({
      message: false,
      mention: true,
      social: true,
      reaction: true,
      hideContent: false,
    });
  });
});

describe('wantsPush', () => {
  it('reads the switch of the type', () => {
    expect(wantsPush(DEFAULT_PUSH_PREFERENCES, 'message')).toBe(true);
    expect(wantsPush(DEFAULT_PUSH_PREFERENCES, 'reaction')).toBe(false);
  });
});
