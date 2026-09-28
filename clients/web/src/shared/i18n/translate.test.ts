import { describe, expect, it } from 'vitest';
import { en } from './en';
import { vi } from './vi';
import { interpolate, pluralKey, resolveText, translate } from './translate';

describe('interpolate', () => {
  it('replaces {name}', () => {
    expect(interpolate('Signed in as {name}', { name: 'An' })).toBe('Signed in as An');
  });

  it('replaces the same placeholder everywhere it appears', () => {
    expect(interpolate('{a} and {a}', { a: 1 })).toBe('1 and 1');
  });

  it('leaves a placeholder with no variable visible, rather than blanking it', () => {
    // A `{count}` on screen is a bug report. An empty gap is a mystery.
    expect(interpolate('{count} members', {})).toBe('{count} members');
  });

  it('does not substitute inherited properties', () => {
    expect(interpolate('{toString}', {})).toBe('{toString}');
  });

  it('is a no-op without variables', () => {
    expect(interpolate('{name}')).toBe('{name}');
  });
});

describe('pluralKey', () => {
  it('picks _one only for exactly one', () => {
    expect(pluralKey('thread.members', 1)).toBe('thread.members_one');
    expect(pluralKey('thread.members', 0)).toBe('thread.members_other');
    expect(pluralKey('thread.members', 2)).toBe('thread.members_other');
  });
});

describe('translate', () => {
  it('reads the catalogue it is handed, not a global one', () => {
    expect(translate(en, 'nav.chats')).toBe('Chats');
    expect(translate(vi, 'nav.chats')).toBe('Tin nhắn');
  });
});

describe('resolveText', () => {
  it('translates our own sentence', () => {
    expect(resolveText(vi, { key: 'nav.signOut' })).toBe('Đăng xuất');
  });

  it("quotes the server's words untouched", () => {
    // The server chose those words. Inventing a translation for them would be
    // inventing a different message (FR-7.2 — a refusal says why).
    expect(resolveText(vi, { text: 'contains a blocked word' })).toBe('contains a blocked word');
  });
});
