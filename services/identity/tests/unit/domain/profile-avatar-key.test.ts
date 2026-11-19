import { describe, expect, it } from 'vitest';
import {
  checkAvatarUpload,
  checkProfileAvatarKey,
  checkStoredAvatar,
  newProfileAvatarKey,
  profileAvatarPrefix,
} from '@identity/domain/profile-avatar-key.js';

const ME = '00000000-0000-7000-8000-000000000001';
const OTHER = '00000000-0000-7000-8000-000000000002';
const FILE = '01920000-0000-7000-8000-00000000abcd';

describe('profile avatar keys (D-122, D-53)', () => {
  it('builds a key under the caller’s own prefix', () => {
    expect(newProfileAvatarKey(ME, FILE, 'webp')).toBe(`avatars/users/${ME}/${FILE}.webp`);
  });

  it('accepts a key it would have built', () => {
    expect(checkProfileAvatarKey(ME, newProfileAvatarKey(ME, FILE, 'webp')).ok).toBe(true);
  });

  it('refuses another user’s key as FORBIDDEN', () => {
    const result = checkProfileAvatarKey(ME, newProfileAvatarKey(OTHER, FILE, 'webp'));
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('refuses a key outside the avatar prefix (a media upload, a group avatar)', () => {
    for (const key of [`uploads/${ME}/${FILE}`, `avatars/conversations/${ME}/${FILE}.webp`, `${FILE}.webp`]) {
      const result = checkProfileAvatarKey(ME, key);
      expect(!result.ok && result.error.code, key).toBe('FORBIDDEN');
    }
  });

  it('refuses anything but one file directly under the prefix', () => {
    for (const rest of ['', `../${OTHER}/${FILE}.webp`, `x/${FILE}.webp`, `${FILE}.gif`, `${FILE}`]) {
      const result = checkProfileAvatarKey(ME, `${profileAvatarPrefix(ME)}${rest}`);
      expect(!result.ok && result.error.code, rest).toBe('INVALID');
    }
  });
});

describe('checkAvatarUpload', () => {
  it('accepts webp, jpeg and png up to the cap', () => {
    expect(checkAvatarUpload('image/webp', 100, 100)).toEqual({ ok: true, value: { extension: 'webp' } });
    expect(checkAvatarUpload('image/jpeg', 1, 100)).toEqual({ ok: true, value: { extension: 'jpg' } });
    expect(checkAvatarUpload('image/png', 1, 100)).toEqual({ ok: true, value: { extension: 'png' } });
  });

  it('refuses an oversize avatar', () => {
    const result = checkAvatarUpload('image/webp', 101, 100);
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('refuses a type that is not an avatar image', () => {
    for (const type of ['image/gif', 'video/mp4', 'image/svg+xml']) {
      expect(checkAvatarUpload(type, 1, 100).ok, type).toBe(false);
    }
  });

  it('refuses a zero or fractional size', () => {
    expect(checkAvatarUpload('image/webp', 0, 100).ok).toBe(false);
    expect(checkAvatarUpload('image/webp', 1.5, 100).ok).toBe(false);
  });
});

describe('checkStoredAvatar', () => {
  it('refuses what S3 says is oversize, whatever the client claimed', () => {
    expect(checkStoredAvatar({ contentType: 'image/webp', sizeBytes: 101 }, 100).ok).toBe(false);
  });

  it('refuses a stored object that is not an avatar image', () => {
    expect(checkStoredAvatar({ contentType: 'text/html', sizeBytes: 1 }, 100).ok).toBe(false);
  });

  it('accepts a stored avatar within the cap', () => {
    expect(checkStoredAvatar({ contentType: 'image/webp', sizeBytes: 100 }, 100).ok).toBe(true);
  });
});

describe('the same rules for a cover (D-166)', () => {
  it('say "cover" where an avatar would say "avatar", and accept and refuse the same things', () => {
    const upload = checkAvatarUpload('image/gif', 10, 100, 'cover');
    expect(!upload.ok && upload.error.message).toContain('cover');
    expect(checkAvatarUpload('image/webp', 10, 100, 'cover').ok).toBe(true);

    const foreign = checkProfileAvatarKey(ME, newProfileAvatarKey(OTHER, FILE, 'webp'), 'cover');
    expect(!foreign.ok && foreign.error.code).toBe('FORBIDDEN');
    expect(!foreign.ok && foreign.error.message).toContain('cover');
    const shape = checkProfileAvatarKey(ME, `${profileAvatarPrefix(ME)}x.gif`, 'cover');
    expect(!shape.ok && shape.error.message).toBe('not a cover key');

    const stored = checkStoredAvatar({ contentType: 'text/html', sizeBytes: 1 }, 100, 'cover');
    expect(!stored.ok && stored.error.message).toContain('stored cover');
  });
});
