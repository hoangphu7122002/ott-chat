import { describe, expect, it } from 'vitest';
import { createCoverUrl } from '@identity/domain/cover-url.js';

describe('createCoverUrl (D-166)', () => {
  it('accepts an https URL, trimmed', () => {
    expect(createCoverUrl('  https://cdn.example.com/c.webp ')).toEqual({
      ok: true,
      value: { url: 'https://cdn.example.com/c.webp' },
    });
  });

  it('accepts null — clearing the cover', () => {
    expect(createCoverUrl(null)).toEqual({ ok: true, value: { url: null } });
  });

  it.each(['', '   ', 'not a url', 'javascript:alert(1)', 'ftp://x/y.png', `https://x/${'a'.repeat(2048)}`])(
    'rejects %j',
    (input) => {
      const result = createCoverUrl(input);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe('INVALID');
        expect(result.error.message).toContain('cover');
      }
    },
  );
});
