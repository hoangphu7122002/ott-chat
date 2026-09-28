import { describe, expect, it } from 'vitest';
import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar.js';
import {
  AVATAR_UPLOAD_TTL_SECONDS,
  requestProfileAvatarUpload,
} from '@identity/application/request-profile-avatar-upload.js';
import { resolveProfileAvatarKey } from '@identity/application/resolve-profile-avatar-key.js';
import { FakeAvatarStorage } from '@identity/tests/unit/fakes.js';

const ME = '00000000-0000-7000-8000-000000000001';
const OTHER = '00000000-0000-7000-8000-000000000002';
const FILE = '01920000-0000-7000-8000-00000000abcd';
const myKey = `avatars/users/${ME}/${FILE}.webp`;

describe('requestProfileAvatarUpload (FR-1.3, D-122)', () => {
  it('presigns a fresh key under the caller’s prefix, capped at AVATAR_MAX_BYTES, for 5 minutes', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await requestProfileAvatarUpload(
      { avatars },
      { callerId: ME, contentType: 'image/webp', sizeBytes: 1000 },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.key).toMatch(new RegExp(`^avatars/users/${ME}/[0-9a-f-]{36}\\.webp$`));
    expect(avatars.presigned).toEqual([
      {
        key: result.value.key,
        contentType: 'image/webp',
        maxBytes: AVATAR_MAX_BYTES,
        expiresSeconds: AVATAR_UPLOAD_TTL_SECONDS,
      },
    ]);
  });

  it('refuses an oversize avatar before anything is signed', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await requestProfileAvatarUpload(
      { avatars },
      { callerId: ME, contentType: 'image/webp', sizeBytes: AVATAR_MAX_BYTES + 1 },
    );
    expect(!result.ok && result.error.code).toBe('INVALID');
    expect(avatars.presigned).toEqual([]);
  });

  it('refuses a content type that is not an avatar image', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await requestProfileAvatarUpload(
      { avatars },
      { callerId: ME, contentType: 'image/gif', sizeBytes: 10 },
    );
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});

describe('resolveProfileAvatarKey (D-122, D-53)', () => {
  it('turns the caller’s uploaded key into its public URL', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(myKey, { contentType: 'image/webp', sizeBytes: 1000 });

    const result = await resolveProfileAvatarKey({ avatars }, { callerId: ME, key: myKey });
    expect(result).toEqual({ ok: true, value: `https://cdn.test/${myKey}` });
  });

  it('refuses another user’s key without asking storage anything', async () => {
    const avatars = new FakeAvatarStorage();
    const theirs = `avatars/users/${OTHER}/${FILE}.webp`;
    avatars.objects.set(theirs, { contentType: 'image/webp', sizeBytes: 1000 });

    const result = await resolveProfileAvatarKey({ avatars }, { callerId: ME, key: theirs });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(avatars.headCalls).toBe(0);
  });

  it('refuses a key under the wrong prefix (a media upload)', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await resolveProfileAvatarKey({ avatars }, { callerId: ME, key: `uploads/${ME}/${FILE}` });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
  });

  it('refuses a key with no object behind it as NOT_FOUND', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await resolveProfileAvatarKey({ avatars }, { callerId: ME, key: myKey });
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses an object S3 reports as oversize', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(myKey, { contentType: 'image/webp', sizeBytes: AVATAR_MAX_BYTES + 1 });
    const result = await resolveProfileAvatarKey({ avatars }, { callerId: ME, key: myKey });
    expect(!result.ok && result.error.code).toBe('INVALID');
  });
});
