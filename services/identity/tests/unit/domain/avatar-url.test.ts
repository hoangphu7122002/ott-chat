import { describe, expect, it } from 'vitest';
import { createAvatarUrl } from '@identity/domain/avatar-url.js';

describe('createAvatarUrl', () => {
  it('accepts an https URL, trimmed', () => {
    expect(createAvatarUrl('  https://cdn.example.com/a.png ')).toEqual({
      ok: true,
      value: { url: 'https://cdn.example.com/a.png' },
    });
  });

  it('accepts null — clearing the avatar', () => {
    expect(createAvatarUrl(null)).toEqual({ ok: true, value: { url: null } });
  });

  it.each(['', '   ', 'not a url', 'javascript:alert(1)', 'ftp://x/y.png', `https://x/${'a'.repeat(2048)}`])(
    'rejects %j',
    (input) => {
      const result = createAvatarUrl(input);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('INVALID');
    },
  );
});
