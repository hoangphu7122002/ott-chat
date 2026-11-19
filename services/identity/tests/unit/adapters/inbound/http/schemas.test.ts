import { describe, expect, it } from 'vitest';
import {
  parseAddContactBody,
  parseSearchQuery,
  parseUpdateMeBody,
} from '@identity/adapters/inbound/http/translate/request.js';

describe('parseUpdateMeBody', () => {
  it('accepts a displayName string', () => {
    const result = parseUpdateMeBody({ displayName: 'Alice' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value.displayName).toBe('Alice');
  });

  it('refuses a string avatarUrl — only avatarKey sets an avatar (QA-2, D-122)', () => {
    for (const avatarUrl of [
      'https://evil.example.com/track.png',
      'https://cdn.example.com/avatars/users/x/a.webp',
      '',
    ]) {
      const result = parseUpdateMeBody({ avatarUrl });
      expect(!result.ok && result.error.code, avatarUrl).toBe('INVALID');
    }
  });

  it('accepts a null avatarUrl — clearing it', () => {
    const result = parseUpdateMeBody({ avatarUrl: null });
    expect(result.ok && result.value.avatarUrl).toBeNull();
  });

  it('rejects a non-string avatarUrl', () => {
    const result = parseUpdateMeBody({ avatarUrl: 42 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
  });

  it('rejects a non-string displayName', () => {
    const result = parseUpdateMeBody({ displayName: 42 });
    expect(result.ok).toBe(false);
  });

  it('refuses a string coverUrl — only coverKey sets a cover (D-167)', () => {
    const result = parseUpdateMeBody({ coverUrl: 'https://evil.example.com/track.png' });
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('accepts a null coverUrl (removing the cover) and a coverKey', () => {
    const removed = parseUpdateMeBody({ coverUrl: null });
    expect(removed.ok && removed.value.coverUrl).toBeNull();
    const set = parseUpdateMeBody({ coverKey: 'avatars/users/u/x.webp' });
    expect(set.ok && set.value.coverKey).toBe('avatars/users/u/x.webp');
  });

  it('refuses coverKey and coverUrl together, but allows a cover next to an avatar', () => {
    expect(parseUpdateMeBody({ coverKey: 'k', coverUrl: null }).ok).toBe(false);
    expect(parseUpdateMeBody({ coverKey: 'k', avatarKey: 'a' }).ok).toBe(true);
  });
});

describe('parseAddContactBody', () => {
  it('accepts a non-empty contactId', () => {
    const result = parseAddContactBody({ contactId: '00000000-0000-7000-8000-000000000002' });
    expect(result.ok).toBe(true);
  });

  it('rejects an empty contactId', () => {
    const result = parseAddContactBody({ contactId: '' });
    expect(result.ok).toBe(false);
  });

  it('rejects a missing contactId', () => {
    const result = parseAddContactBody({});
    expect(result.ok).toBe(false);
  });
});

describe('parseSearchQuery', () => {
  it('defaults q to empty and limit to 20', () => {
    const result = parseSearchQuery({});
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ q: '', limit: 20 });
  });

  it('coerces a string limit to a number', () => {
    const result = parseSearchQuery({ q: 'alice', limit: '5' });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ q: 'alice', limit: 5 });
  });

  it('rejects a limit above 100', () => {
    const result = parseSearchQuery({ limit: '101' });
    expect(result.ok).toBe(false);
  });

  it('rejects a limit below 1', () => {
    const result = parseSearchQuery({ limit: '0' });
    expect(result.ok).toBe(false);
  });
});
