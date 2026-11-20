import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getMe, patchMe } from '@identity/adapters/inbound/http/handlers.js';
import { postMeAvatarUploadUrl } from '@identity/adapters/inbound/http/handlers/avatar.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import {
  FakeAvatarStorage,
  FakeAccountDeletionRepository,
  FakeAdminAccountRepository,
  FakeAdminDirectory,
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

const ME = '00000000-0000-7000-8000-000000000001';
const OTHER = '00000000-0000-7000-8000-000000000002';
const FILE = '01920000-0000-7000-8000-00000000abcd';
const myKey = `avatars/users/${ME}/${FILE}.webp`;

const email = createEmail('alice@example.com');
const name = createDisplayName('Alice');
if (!email.ok || !name.ok) throw new Error('setup failed');
const alice: Profile = {
  id: ME,
  email: email.value,
  displayName: name.value,
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
  deletedAt: null,
};

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: ME, email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

function makeDeps(overrides: Partial<IdentityDeps> = {}): IdentityDeps {
  return {
    profiles: new FakeProfileRepository([alice]),
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    admins: new FakeAdminDirectory(),
    adminAccounts: new FakeAdminAccountRepository(),
    deletions: new FakeAccountDeletionRepository(),
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken,
    ...overrides,
  };
}

const request = (body: unknown): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params: {},
  query: {},
  body,
});

describe('POST /me/avatar/upload-url (D-122)', () => {
  it('answers 201 with a presigned POST under the caller’s prefix', async () => {
    const response = await postMeAvatarUploadUrl(
      makeDeps({ avatars: new FakeAvatarStorage() }),
      request({ contentType: 'image/webp', sizeBytes: 2048 }),
    );
    expect(response.status).toBe(201);
    expect((response.body as { key: string }).key.startsWith(`avatars/users/${ME}/`)).toBe(true);
  });

  it('answers 404 where no bucket is configured', async () => {
    const response = await postMeAvatarUploadUrl(
      makeDeps(),
      request({ contentType: 'image/webp', sizeBytes: 1 }),
    );
    expect(response.status).toBe(404);
  });

  it('answers 400 for an oversize avatar', async () => {
    const response = await postMeAvatarUploadUrl(
      makeDeps({ avatars: new FakeAvatarStorage() }),
      request({ contentType: 'image/webp', sizeBytes: 10 * 1024 * 1024 }),
    );
    expect(response.status).toBe(400);
  });

  it('answers 401 without a token', async () => {
    const response = await postMeAvatarUploadUrl(makeDeps({ avatars: new FakeAvatarStorage() }), {
      ...request({ contentType: 'image/webp', sizeBytes: 1 }),
      headers: {},
    });
    expect(response.status).toBe(401);
  });
});

describe('PATCH /me { avatarKey } (D-122, D-53)', () => {
  it('stores the public URL of an uploaded key, and GET /me shows it', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(myKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = makeDeps({ avatars });

    const response = await patchMe(deps, request({ avatarKey: myKey }));
    expect(response.status).toBe(204);

    const me = await getMe(deps, request(undefined));
    expect((me.body as { avatarUrl: string | null }).avatarUrl).toBe(`https://cdn.test/${myKey}`);
  });

  it('refuses another user’s key with 403 and stores nothing', async () => {
    const avatars = new FakeAvatarStorage();
    const theirs = `avatars/users/${OTHER}/${FILE}.webp`;
    avatars.objects.set(theirs, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = makeDeps({ avatars });

    const response = await patchMe(deps, request({ avatarKey: theirs, displayName: 'Mallory' }));
    expect(response.status).toBe(403);

    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({ displayName: 'Alice', avatarUrl: null });
  });

  it('refuses a key with nothing uploaded behind it with 404', async () => {
    const response = await patchMe(
      makeDeps({ avatars: new FakeAvatarStorage() }),
      request({ avatarKey: myKey }),
    );
    expect(response.status).toBe(404);
  });

  it('refuses a free-text avatarUrl with 400 and stores nothing (QA-2)', async () => {
    const deps = makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await patchMe(deps, request({ avatarUrl: 'https://evil.example.com/track.png' }));
    expect(response.status).toBe(400);

    const me = await getMe(deps, request(undefined));
    expect((me.body as { avatarUrl: string | null }).avatarUrl).toBeNull();
  });

  it('refuses avatarKey and avatarUrl together with 400', async () => {
    const response = await patchMe(
      makeDeps({ avatars: new FakeAvatarStorage() }),
      request({ avatarKey: myKey, avatarUrl: null }),
    );
    expect(response.status).toBe(400);
  });

  it('still clears the avatar with avatarUrl: null', async () => {
    const deps = makeDeps({
      profiles: new FakeProfileRepository([{ ...alice, avatarUrl: 'https://x.test/a.png' }]),
    });
    const response = await patchMe(deps, request({ avatarUrl: null }));
    expect(response.status).toBe(204);
    const me = await getMe(deps, request(undefined));
    expect((me.body as { avatarUrl: string | null }).avatarUrl).toBeNull();
  });
});
