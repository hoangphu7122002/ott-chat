import { describe, expect, it } from 'vitest';
import { userMediaPrefixes } from '@media/domain/user-media-prefixes.js';

const USER = '0196f3a0-1111-7222-8333-944455556666';

describe('userMediaPrefixes (D-53, D-122, D-147)', () => {
  it('names the two places a user puts objects: their uploads and their profile picture', () => {
    const result = userMediaPrefixes(USER);

    expect(result).toEqual({
      ok: true,
      value: [`uploads/${USER}/`, `avatars/users/${USER}/`],
    });
  });

  it('every prefix ends in a slash, so one user id can never be a prefix of another', () => {
    const result = userMediaPrefixes(USER);

    expect(result.ok && result.value.every((p) => p.endsWith('/'))).toBe(true);
  });

  it('never leaves group avatars to a person: they are not in the list', () => {
    const result = userMediaPrefixes(USER);

    expect(result.ok && result.value.some((p) => p.startsWith('avatars/conversations/'))).toBe(false);
  });

  it.each(['', '..', '../x', `${USER}/..`, 'uploads/', 'u1', `${USER}/extra`])(
    'refuses %j — an id that is not a uuid could widen the delete',
    (userId) => {
      const result = userMediaPrefixes(userId);

      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe('INVALID');
    },
  );
});
