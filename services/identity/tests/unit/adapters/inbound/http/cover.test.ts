import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getMe, patchMe } from '@identity/adapters/inbound/http/handlers.js';
import { postMeCoverUploadUrl } from '@identity/adapters/inbound/http/handlers/cover.js';
import { getUser } from '@identity/adapters/inbound/http/handlers/people.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import { createRateLimiter, type RateCounter } from '@ott/kernel';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import { IdentityRate } from '@identity/application/rate-rules.js';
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

const profileOf = (id: string, name: string, mail: string): Profile => {
  const email = createEmail(mail);
  const displayName = createDisplayName(name);
  if (!email.ok || !displayName.ok) throw new Error('setup failed');
  return {
    id,
    email: email.value,
    displayName: displayName.value,
    avatarUrl: null,
    coverUrl: null,
    showReadReceipts: true,
    showLastSeen: true,
    deletedAt: null,
  };
};
const alice = profileOf(ME, 'Alice', 'alice@example.com');
const bob = { ...profileOf(OTHER, 'Bob', 'bob@example.com'), coverUrl: 'https://cdn.test/bob-cover.webp' };

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: ME, email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

function makeDeps(overrides: Partial<IdentityDeps> = {}): IdentityDeps {
  return {
    profiles: new FakeProfileRepository([alice, bob]),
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

const request = (body: unknown, params: Record<string, string> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params,
  query: {},
  body,
});

describe('POST /me/cover/upload-url (D-167)', () => {
  it('answers 201 with a presigned POST under the caller’s prefix', async () => {
    const response = await postMeCoverUploadUrl(
      makeDeps({ avatars: new FakeAvatarStorage() }),
      request({ contentType: 'image/webp', sizeBytes: 90_000 }),
    );
    expect(response.status).toBe(201);
    expect((response.body as { key: string }).key.startsWith(`avatars/users/${ME}/`)).toBe(true);
  });

  it('answers 404 where no bucket is configured', async () => {
    const response = await postMeCoverUploadUrl(
      makeDeps(),
      request({ contentType: 'image/webp', sizeBytes: 1 }),
    );
    expect(response.status).toBe(404);
  });

  it('answers 400 for an oversize cover and for a type that is not an image', async () => {
    const deps = makeDeps({ avatars: new FakeAvatarStorage() });
    const big = await postMeCoverUploadUrl(
      deps,
      request({ contentType: 'image/webp', sizeBytes: 10_000_000 }),
    );
    const wrong = await postMeCoverUploadUrl(deps, request({ contentType: 'text/html', sizeBytes: 10 }));
    expect([big.status, wrong.status]).toEqual([400, 400]);
  });

  it('answers 401 without a token', async () => {
    const response = await postMeCoverUploadUrl(makeDeps({ avatars: new FakeAvatarStorage() }), {
      ...request({ contentType: 'image/webp', sizeBytes: 1 }),
      headers: {},
    });
    expect(response.status).toBe(401);
  });

  it('answers 429 once the caller has used their cover uploads', async () => {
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
      clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
      rules: { [IdentityRate.coverUpload]: { limit: 1, windowSec: 60 } },
    });
    const deps = makeDeps({ avatars: new FakeAvatarStorage(), limiter });
    const body = { contentType: 'image/webp', sizeBytes: 1000 };

    const first = await postMeCoverUploadUrl(deps, request(body));
    const second = await postMeCoverUploadUrl(deps, request(body));
    expect([first.status, second.status]).toEqual([201, 429]);
  });
});

describe('PATCH /me { coverKey } (D-167, D-53)', () => {
  it('stores the public URL of an uploaded key, and GET /me shows it next to the unchanged avatar', async () => {
    const avatars = new FakeAvatarStorage();
    avatars.objects.set(myKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = makeDeps({ avatars });

    const response = await patchMe(deps, request({ coverKey: myKey }));
    expect(response.status).toBe(204);

    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({ coverUrl: `https://cdn.test/${myKey}`, avatarUrl: null });
  });

  it('sets a cover and an avatar from two uploads in one request', async () => {
    const avatars = new FakeAvatarStorage();
    const avatarKey = `avatars/users/${ME}/01920000-0000-7000-8000-00000000beef.webp`;
    avatars.objects.set(myKey, { contentType: 'image/webp', sizeBytes: 2048 });
    avatars.objects.set(avatarKey, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = makeDeps({ avatars });

    expect((await patchMe(deps, request({ coverKey: myKey, avatarKey }))).status).toBe(204);
    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({
      coverUrl: `https://cdn.test/${myKey}`,
      avatarUrl: `https://cdn.test/${avatarKey}`,
    });
  });

  it('refuses another user’s key with 403 and stores nothing, not even a rename', async () => {
    const avatars = new FakeAvatarStorage();
    const theirs = `avatars/users/${OTHER}/${FILE}.webp`;
    avatars.objects.set(theirs, { contentType: 'image/webp', sizeBytes: 2048 });
    const deps = makeDeps({ avatars });

    const response = await patchMe(deps, request({ coverKey: theirs, displayName: 'Mallory' }));
    expect(response.status).toBe(403);

    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({ displayName: 'Alice', coverUrl: null });
  });

  it('refuses a key with nothing uploaded behind it with 404', async () => {
    const response = await patchMe(
      makeDeps({ avatars: new FakeAvatarStorage() }),
      request({ coverKey: myKey }),
    );
    expect(response.status).toBe(404);
  });

  it('answers 404 for a coverKey where no bucket is configured', async () => {
    const response = await patchMe(makeDeps(), request({ coverKey: myKey }));
    expect(response.status).toBe(404);
  });

  it('refuses a free-text coverUrl with 400 and stores nothing', async () => {
    const deps = makeDeps({ avatars: new FakeAvatarStorage() });
    const response = await patchMe(deps, request({ coverUrl: 'https://evil.example.com/track.png' }));
    expect(response.status).toBe(400);

    const me = await getMe(deps, request(undefined));
    expect((me.body as { coverUrl: string | null }).coverUrl).toBeNull();
  });

  it('removes the cover with coverUrl: null, and leaves the avatar', async () => {
    const deps = makeDeps({
      profiles: new FakeProfileRepository([
        { ...alice, avatarUrl: 'https://x.test/a.png', coverUrl: 'https://x.test/c.webp' },
      ]),
    });
    expect((await patchMe(deps, request({ coverUrl: null }))).status).toBe(204);
    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({ coverUrl: null, avatarUrl: 'https://x.test/a.png' });
  });
});

describe('GET /users/:id carries the cover (D-167)', () => {
  it('shows another person’s cover and still never their email (FR-1.5)', async () => {
    const response = await getUser(makeDeps(), request(undefined, { id: OTHER }));
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({ id: OTHER, coverUrl: 'https://cdn.test/bob-cover.webp' });
    expect(JSON.stringify(response.body)).not.toContain('@');
  });
});
