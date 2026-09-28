import { describe, expect, it } from 'vitest';
import {
  createMockContactsService,
  createRealContactsService,
} from '@web/modules/contacts/services/contactsService';

/** The slice of the http client `apiCall` needs — a fake, like `fakeLocalStorage` in tokenStorage.test.ts. */
function fakeClient(handlers: {
  get?: (url: string, config?: unknown) => Promise<{ data: any }>;
  post?: (url: string, body?: unknown) => Promise<{ data: any }>;
  delete?: (url: string) => Promise<{ data: any }>;
}) {
  return {
    get: handlers.get ?? (() => Promise.reject(new Error('unexpected GET'))),
    post: handlers.post ?? (() => Promise.reject(new Error('unexpected POST'))),
    delete: handlers.delete ?? (() => Promise.reject(new Error('unexpected DELETE'))),
  };
}

describe('createMockContactsService', () => {
  it('getContacts resolves with the seeded contacts', async () => {
    const service = createMockContactsService();

    const result = await service.getContacts();

    expect(result.ok).toBe(true);
    expect(result.ok && result.value).toEqual([
      {
        contactId: 'mock-user-2',
        displayName: 'Mock User 2',
        avatarUrl: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('addContact appends to what getContacts returns afterwards', async () => {
    const service = createMockContactsService([]);

    const added = await service.addContact({ contactId: 'u9' });
    const after = await service.getContacts();

    expect(added).toEqual({ ok: true, value: { contactId: 'u9' } });
    expect(after.ok && after.value).toHaveLength(1);
    expect(after.ok && after.value[0]?.contactId).toBe('u9');
  });

  it('removeContact drops exactly that contact', async () => {
    const service = createMockContactsService([
      { contactId: 'keep', displayName: 'keep', avatarUrl: null, createdAt: '2026-01-01T00:00:00.000Z' },
      { contactId: 'drop', displayName: 'drop', avatarUrl: null, createdAt: '2026-01-01T00:00:00.000Z' },
    ]);

    const removed = await service.removeContact('drop');
    const after = await service.getContacts();

    expect(removed).toEqual({ ok: true, value: undefined });
    expect(after.ok && after.value.map((c) => c.contactId)).toEqual(['keep']);
  });

  it('removing a contact that is not there is a no-op, not an error', async () => {
    const service = createMockContactsService([
      { contactId: 'keep', displayName: 'keep', avatarUrl: null, createdAt: '2026-01-01T00:00:00.000Z' },
    ]);

    const removed = await service.removeContact('missing');
    const after = await service.getContacts();

    expect(removed).toEqual({ ok: true, value: undefined });
    expect(after.ok && after.value.map((c) => c.contactId)).toEqual(['keep']);
  });

  it('searchUsers resolves with results shaped like UserSearchResultDto', async () => {
    const service = createMockContactsService();

    const result = await service.searchUsers('an');

    expect(result.ok).toBe(true);
    expect(result.ok && result.value[0]).toMatchObject({
      id: expect.any(String),
      displayName: expect.any(String),
    });
  });
});

describe('createRealContactsService', () => {
  it('getContacts requests GET /contacts and unwraps the response body', async () => {
    const client = fakeClient({
      get: (url) => {
        expect(url).toBe('/contacts');
        return Promise.resolve({
          data: [
            { contactId: 'u1', displayName: 'u1', avatarUrl: null, createdAt: '2026-01-01T00:00:00.000Z' },
          ],
        });
      },
    });

    const result = await createRealContactsService(client).getContacts();

    expect(result).toEqual({
      ok: true,
      value: [{ contactId: 'u1', displayName: 'u1', avatarUrl: null, createdAt: '2026-01-01T00:00:00.000Z' }],
    });
  });

  it('addContact sends POST /contacts with the request body', async () => {
    let sentBody: unknown;
    const client = fakeClient({
      post: (url, body) => {
        sentBody = body;
        expect(url).toBe('/contacts');
        return Promise.resolve({ data: { contactId: 'u2' } });
      },
    });

    const result = await createRealContactsService(client).addContact({ contactId: 'u2' });

    expect(sentBody).toEqual({ contactId: 'u2' });
    expect(result).toEqual({ ok: true, value: { contactId: 'u2' } });
  });

  it('removeContact sends DELETE /contacts/:id, the id in the path', async () => {
    const client = fakeClient({
      delete: (url) => {
        expect(url).toBe('/contacts/u3');
        return Promise.resolve({ data: undefined });
      },
    });

    const result = await createRealContactsService(client).removeContact('u3');

    expect(result).toEqual({ ok: true, value: undefined });
  });

  it('searchUsers sends GET /users with q as a query param', async () => {
    const client = fakeClient({
      get: (url, config) => {
        expect(url).toBe('/users');
        expect(config).toEqual({ params: { q: 'an' } });
        return Promise.resolve({ data: [{ id: 'u4', displayName: 'An' }] });
      },
    });

    const result = await createRealContactsService(client).searchUsers('an');

    expect(result).toEqual({ ok: true, value: [{ id: 'u4', displayName: 'An' }] });
  });

  it('getContacts maps a transport failure to a NETWORK ApiError, never a thrown exception', async () => {
    const client = fakeClient({ get: () => Promise.reject(new Error('ECONNREFUSED')) });

    const result = await createRealContactsService(client).getContacts();

    // `clientText` says the sentence is this client's, not the server's, so a
    // view knows it may translate it (T22).
    expect(result).toEqual({
      ok: false,
      error: { code: 'NETWORK', message: 'Could not reach the server.', clientText: 'network' },
    });
  });
});
