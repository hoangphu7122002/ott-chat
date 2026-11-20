import { describe, expect, it } from 'vitest';
import {
  applyProfileUpdate,
  createMockProfileService,
  createRealProfileService,
} from '@web/modules/profile/services/profileService';

/** The slice of the http client `apiCall` needs — a fake, like `fakeLocalStorage` in tokenStorage.test.ts. */
function fakeClient(handlers: {
  get?: (url: string) => Promise<{ data: any }>;
  patch?: (url: string, body?: unknown) => Promise<{ data: any }>;
  post?: (url: string, body?: unknown) => Promise<{ data: any }>;
}) {
  return {
    get: handlers.get ?? (() => Promise.reject(new Error('unexpected GET'))),
    post: handlers.post ?? (() => Promise.reject(new Error('unexpected POST'))),
    patch: handlers.patch ?? (() => Promise.reject(new Error('unexpected PATCH'))),
  };
}

describe('createMockProfileService', () => {
  it('getMe resolves with the seeded profile', async () => {
    const service = createMockProfileService();

    const result = await service.getMe();

    expect(result).toEqual({
      ok: true,
      value: {
        id: 'mock-user-1',
        email: 'an@example.com',
        displayName: 'An Nguyen',
        avatarUrl: null,
        coverUrl: null,
        showReadReceipts: true,
        showLastSeen: true,
      },
    });
  });

  it('updateMe changes the displayName getMe returns afterwards', async () => {
    const service = createMockProfileService();

    const update = await service.updateMe({ displayName: 'New Name' });
    const after = await service.getMe();

    expect(update).toEqual({ ok: true, value: undefined });
    expect(after.ok).toBe(true);
    expect(after.ok && after.value.displayName).toBe('New Name');
  });

  it('updateMe leaves every other field untouched', async () => {
    const service = createMockProfileService();

    await service.updateMe({ displayName: 'New Name' });
    const after = await service.getMe();

    expect(after.ok && after.value.email).toBe('an@example.com');
    expect(after.ok && after.value.id).toBe('mock-user-1');
  });
});

describe('applyProfileUpdate', () => {
  const base = {
    id: 'u1',
    email: 'a@example.com',
    displayName: 'A',
    avatarUrl: null,
    coverUrl: null,
    showReadReceipts: true,
    showLastSeen: true,
  };

  // FR-3.9, D-173
  it('applies each privacy toggle alone and leaves the other', () => {
    expect(applyProfileUpdate(base, { showReadReceipts: false })).toEqual({
      ...base,
      showReadReceipts: false,
    });
    expect(applyProfileUpdate(base, { showLastSeen: false })).toEqual({ ...base, showLastSeen: false });
    expect(applyProfileUpdate({ ...base, showReadReceipts: false }, { showLastSeen: false })).toEqual({
      ...base,
      showReadReceipts: false,
      showLastSeen: false,
    });
  });

  // QA-2: `avatarUrl` can only clear now (`null`); an avatar is set by `avatarKey`.
  it('renames and leaves the avatar when only displayName is sent (FR-1.3)', () => {
    const withAvatar = { ...base, avatarUrl: 'https://x/a.png' };
    expect(applyProfileUpdate(withAvatar, { displayName: 'B' })).toEqual({
      ...withAvatar,
      displayName: 'B',
    });
  });

  it('clears the avatar with null', () => {
    expect(
      applyProfileUpdate({ ...base, avatarUrl: 'https://x/a.png' }, { avatarUrl: null }).avatarUrl,
    ).toBeNull();
  });

  it('leaves the avatar when only the name is sent', () => {
    expect(applyProfileUpdate({ ...base, avatarUrl: 'https://x/a.png' }, { displayName: 'B' })).toEqual({
      ...base,
      displayName: 'B',
      avatarUrl: 'https://x/a.png',
    });
  });
});

describe('createRealProfileService', () => {
  it('getMe requests GET /me and unwraps the response body', async () => {
    const client = fakeClient({
      get: (url) => {
        expect(url).toBe('/me');
        return Promise.resolve({
          data: { id: 'u1', email: 'a@b.com', displayName: 'A', avatarUrl: null, coverUrl: null },
        });
      },
    });

    const result = await createRealProfileService(client).getMe();

    expect(result).toEqual({
      ok: true,
      value: { id: 'u1', email: 'a@b.com', displayName: 'A', avatarUrl: null, coverUrl: null },
    });
  });

  it('getMe maps a transport failure to a NETWORK ApiError, never a thrown exception', async () => {
    const client = fakeClient({ get: () => Promise.reject(new Error('ECONNREFUSED')) });

    const result = await createRealProfileService(client).getMe();

    // `clientText` says the sentence is this client's, not the server's, so a
    // view knows it may translate it (T22).
    expect(result).toEqual({
      ok: false,
      error: { code: 'NETWORK', message: 'Could not reach the server.', clientText: 'network' },
    });
  });

  it('updateMe sends PATCH /me with the request body', async () => {
    let sentBody: unknown;
    const client = fakeClient({
      patch: (url, body) => {
        sentBody = body;
        expect(url).toBe('/me');
        return Promise.resolve({ data: undefined });
      },
    });

    const result = await createRealProfileService(client).updateMe({ displayName: 'New Name' });

    expect(sentBody).toEqual({ displayName: 'New Name' });
    expect(result).toEqual({ ok: true, value: undefined });
  });

  it('getCoverUploadUrl posts to /me/cover/upload-url (D-167)', async () => {
    let seen: { url: string; body: unknown } | undefined;
    const presigned = { url: 'https://bucket', fields: { key: 'k' }, key: 'avatars/users/u1/c.webp' };
    const client = fakeClient({
      post: (url, body) => {
        seen = { url, body };
        return Promise.resolve({ data: presigned });
      },
    });

    const result = await createRealProfileService(client).getCoverUploadUrl({
      contentType: 'image/webp',
      sizeBytes: 90_000,
    });

    expect(seen).toEqual({
      url: '/me/cover/upload-url',
      body: { contentType: 'image/webp', sizeBytes: 90_000 },
    });
    expect(result).toEqual({ ok: true, value: presigned });
  });

  it('setCover patches { coverKey }, and nothing else', async () => {
    let sentBody: unknown;
    const client = fakeClient({
      patch: (_url, body) => {
        sentBody = body;
        return Promise.resolve({ data: undefined });
      },
    });

    await createRealProfileService(client).setCover('avatars/users/u1/c.webp');

    expect(sentBody).toEqual({ coverKey: 'avatars/users/u1/c.webp' });
  });
});

describe('the cover (D-167)', () => {
  const base = {
    id: 'u1',
    email: 'a@example.com',
    displayName: 'A',
    avatarUrl: 'https://x/a.png',
    showReadReceipts: true,
    showLastSeen: true,
  };

  it('applyProfileUpdate removes the cover with null and leaves the avatar and name', () => {
    expect(applyProfileUpdate({ ...base, coverUrl: 'https://x/c.webp' }, { coverUrl: null })).toEqual({
      ...base,
      coverUrl: null,
    });
  });

  it('applyProfileUpdate leaves the cover when only the name is sent', () => {
    expect(applyProfileUpdate({ ...base, coverUrl: 'https://x/c.webp' }, { displayName: 'B' })).toEqual({
      ...base,
      displayName: 'B',
      coverUrl: 'https://x/c.webp',
    });
  });

  it('the mock sets a cover for the caller’s own key and refuses anyone else’s', async () => {
    const service = createMockProfileService();
    const presigned = await service.getCoverUploadUrl({ contentType: 'image/webp', sizeBytes: 1000 });
    expect(presigned.ok && presigned.value.key.startsWith('avatars/users/mock-user-1/')).toBe(true);

    const refused = await service.setCover('avatars/users/someone-else/x.webp');
    expect(!refused.ok && refused.error.code).toBe('FORBIDDEN');
    const before = await service.getMe();
    expect(before.ok && before.value.coverUrl).toBeNull();

    if (!presigned.ok) throw new Error('no presign');
    expect((await service.setCover(presigned.value.key)).ok).toBe(true);
    const after = await service.getMe();
    expect(after.ok && after.value.coverUrl).not.toBeNull();
  });
});
