import { describe, expect, it } from 'vitest';
import { createRateLimiter, fixedClock, ok, type RateCounter } from '@ott/kernel';
import { COVER_MAX_BYTES } from '@identity/contract/api/profile.js';
import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar.js';
import { AVATAR_UPLOAD_TTL_SECONDS } from '@identity/application/request-profile-avatar-upload.js';
import { requestProfileCoverUpload } from '@identity/application/request-profile-cover-upload.js';
import { resolveProfileCoverKey } from '@identity/application/resolve-profile-cover-key.js';
import { IdentityRate } from '@identity/application/rate-rules.js';
import { FakeAvatarStorage } from '@identity/tests/unit/fakes.js';

const ME = '00000000-0000-7000-8000-000000000001';
const OTHER = '00000000-0000-7000-8000-000000000002';
const FILE = '01920000-0000-7000-8000-00000000abcd';
const myKey = `avatars/users/${ME}/${FILE}.webp`;

describe('the cover limit (D-166)', () => {
  it('is the avatar limit, so one number caps every profile image', () => {
    expect(COVER_MAX_BYTES).toBe(AVATAR_MAX_BYTES);
  });
});

describe('requestProfileCoverUpload (FR-1.3, D-166)', () => {
  it('presigns a fresh key under the caller’s avatar prefix, capped at COVER_MAX_BYTES, for 5 minutes', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await requestProfileCoverUpload(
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
        maxBytes: COVER_MAX_BYTES,
        expiresSeconds: AVATAR_UPLOAD_TTL_SECONDS,
      },
    ]);
  });

  it('refuses an oversize cover before anything is signed, in the cover’s words', async () => {
    const avatars = new FakeAvatarStorage();
    const result = await requestProfileCoverUpload(
      { avatars },
      { callerId: ME, contentType: 'image/webp', sizeBytes: COVER_MAX_BYTES + 1 },
    );
    expect(!result.ok && result.error.code).toBe('INVALID');
    expect(!result.ok && result.error.message).toContain('cover');
    expect(avatars.presigned).toEqual([]);
  });

  it('refuses a content type that is not an image the app draws', async () => {
    const result = await requestProfileCoverUpload(
      { avatars: new FakeAvatarStorage() },
      { callerId: ME, contentType: 'image/gif', sizeBytes: 10 },
    );
    expect(!result.ok && result.error.code).toBe('INVALID');
  });

  it('counts the request against the per-user cover rule, and answers RATE_LIMITED past it', async () => {
    const rows = new Map<string, number>();
    const counter: RateCounter = {
      increment: (key, windowStartMs) => {
        const k = `${key}@${windowStartMs}`;
        rows.set(k, (rows.get(k) ?? 0) + 1);
        return Promise.resolve(ok(rows.get(k) as number));
      },
    };
    const limiter = createRateLimiter({
      counter,
      clock: fixedClock(new Date('2026-01-01T00:00:30Z')),
      rules: { [IdentityRate.coverUpload]: { limit: 1, windowSec: 60 } },
    });
    const avatars = new FakeAvatarStorage();
    const input = { callerId: ME, contentType: 'image/webp', sizeBytes: 10 };

    const first = await requestProfileCoverUpload({ avatars, limiter }, input);
    const second = await requestProfileCoverUpload({ avatars, limiter }, input);

    expect(first.ok).toBe(true);
    expect(!second.ok && second.error.code).toBe('RATE_LIMITED');
    expect(avatars.presigned).toHaveLength(1);
  });
});

describe('resolveProfileCoverKey (D-166, D-53)', () => {
  it('turns the caller’s uploaded key into its public URL', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(myKey, { contentType: 'image/webp', sizeBytes: 1000 });

    const result = await resolveProfileCoverKey({ avatars }, { callerId: ME, key: myKey });
    expect(result).toEqual({ ok: true, value: `https://cdn.test/${myKey}` });
  });

  it('refuses another user’s key without asking storage anything', async () => {
    const avatars = new FakeAvatarStorage();
    const theirs = `avatars/users/${OTHER}/${FILE}.webp`;
    avatars.objects.set(theirs, { contentType: 'image/webp', sizeBytes: 1000 });

    const result = await resolveProfileCoverKey({ avatars }, { callerId: ME, key: theirs });
    expect(!result.ok && result.error.code).toBe('FORBIDDEN');
    expect(avatars.headCalls).toBe(0);
  });

  it('refuses a key under another prefix (a media upload, a group avatar)', async () => {
    for (const key of [`uploads/${ME}/${FILE}`, `avatars/conversations/${ME}/${FILE}.webp`]) {
      const result = await resolveProfileCoverKey(
        { avatars: new FakeAvatarStorage() },
        { callerId: ME, key },
      );
      expect(!result.ok && result.error.code, key).toBe('FORBIDDEN');
    }
  });

  it('answers NOT_FOUND when nothing was uploaded under the key', async () => {
    const result = await resolveProfileCoverKey(
      { avatars: new FakeAvatarStorage() },
      { callerId: ME, key: myKey },
    );
    expect(!result.ok && result.error.code).toBe('NOT_FOUND');
  });

  it('refuses an object that is not an image or is over the cap', async () => {
    const wrongType = new FakeAvatarStorage();
    wrongType.objects.set(myKey, { contentType: 'text/html', sizeBytes: 10 });
    const tooBig = new FakeAvatarStorage();
    tooBig.objects.set(myKey, { contentType: 'image/webp', sizeBytes: COVER_MAX_BYTES + 1 });

    for (const avatars of [wrongType, tooBig]) {
      const result = await resolveProfileCoverKey({ avatars }, { callerId: ME, key: myKey });
      expect(!result.ok && result.error.code).toBe('INVALID');
    }
  });
});
