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
  const base = { id: 'u1', email: 'a@example.com', displayName: 'A', avatarUrl: null };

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
          data: { id: 'u1', email: 'a@b.com', displayName: 'A', avatarUrl: null },
        });
      },
    });

    const result = await createRealProfileService(client).getMe();

    expect(result).toEqual({
      ok: true,
      value: { id: 'u1', email: 'a@b.com', displayName: 'A', avatarUrl: null },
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
});
