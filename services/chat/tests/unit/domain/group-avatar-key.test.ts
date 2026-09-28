import { describe, expect, it } from 'vitest';
import {
  checkAvatarUpload,
  checkGroupAvatarKey,
  checkStoredAvatar,
  groupAvatarPrefix,
  newGroupAvatarKey,
} from '@chat/domain/group-avatar-key.js';

const GROUP = '00000000-0000-7000-8000-00000000000a';
const OTHER_GROUP = '00000000-0000-7000-8000-00000000000b';
const FILE = '01920000-0000-7000-8000-00000000abcd';

describe('group avatar keys (D-122, D-53)', () => {
  it('builds a key under the group’s own prefix', () => {
    expect(newGroupAvatarKey(GROUP, FILE, 'webp')).toBe(`avatars/conversations/${GROUP}/${FILE}.webp`);
  });

  it('accepts a key it would have built', () => {
    expect(checkGroupAvatarKey(GROUP, newGroupAvatarKey(GROUP, FILE, 'png')).ok).toBe(true);
  });

  it('refuses another group’s key as FORBIDDEN', () => {
    const result = checkGroupAvatarKey(GROUP, newGroupAvatarKey(OTHER_GROUP, FILE, 'webp'));
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('refuses a key under the wrong prefix (a user avatar, a media upload)', () => {
    for (const key of [`avatars/users/${GROUP}/${FILE}.webp`, `uploads/${GROUP}/${FILE}`]) {
      const result = checkGroupAvatarKey(GROUP, key);
      expect(!result.ok && result.error.code, key).toBe('FORBIDDEN');
    }
  });

  it('refuses anything but one file directly under the prefix', () => {
    for (const rest of ['', `../${OTHER_GROUP}/${FILE}.webp`, `a/${FILE}.webp`, `${FILE}.svg`]) {
      const result = checkGroupAvatarKey(GROUP, `${groupAvatarPrefix(GROUP)}${rest}`);
      expect(!result.ok && result.error.code, rest).toBe('INVALID');
    }
  });

  it('checks the upload and the stored object against the same cap', () => {
    expect(checkAvatarUpload('image/webp', 100, 100).ok).toBe(true);
    expect(checkAvatarUpload('image/webp', 101, 100).ok).toBe(false);
    expect(checkAvatarUpload('image/gif', 1, 100).ok).toBe(false);
    expect(checkStoredAvatar({ contentType: 'image/webp', sizeBytes: 101 }, 100).ok).toBe(false);
    expect(checkStoredAvatar({ contentType: 'application/pdf', sizeBytes: 1 }, 100).ok).toBe(false);
  });
});
