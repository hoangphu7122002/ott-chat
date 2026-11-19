import { describe, expect, it } from 'vitest';
import { coverPresence } from './cover';

describe('coverPresence', () => {
  it('is the URL when there is one, trimmed', () => {
    expect(coverPresence('https://cdn.test/c.webp')).toBe('https://cdn.test/c.webp');
    expect(coverPresence('  https://cdn.test/c.webp ')).toBe('https://cdn.test/c.webp');
  });

  it('is null for no cover, however it arrives: null, undefined (a profile cached before covers), blank', () => {
    expect(coverPresence(null)).toBeNull();
    expect(coverPresence(undefined)).toBeNull();
    expect(coverPresence('')).toBeNull();
    expect(coverPresence('   ')).toBeNull();
  });
});
