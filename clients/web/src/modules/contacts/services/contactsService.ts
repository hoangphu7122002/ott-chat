import { apiCall, httpClient } from '@web/api';
import type { ApiResult } from '@web/api';
import type {
  AddContactRequest,
  AddContactResponse,
  ContactDto,
  UserSearchResultDto,
} from '@web/modules/contacts/types';

/**
 * What the contacts screen needs from identity. Built from `@identity/contract/api`
 * types (ADR-007 §4) — both implementations below satisfy this same interface, so a
 * server-side shape change fails the mock at compile time instead of silently.
 *
 * Returns `ApiResult`, the same shape `httpClient.ts` documents for every service
 * method: a failure is a value the caller must handle, not an exception it can
 * forget to catch.
 */
export interface ContactsService {
  getContacts(): Promise<ApiResult<ContactDto[]>>;
  addContact(request: AddContactRequest): Promise<ApiResult<AddContactResponse>>;
  removeContact(contactId: string): Promise<ApiResult<void>>;
  searchUsers(query: string): Promise<ApiResult<UserSearchResultDto[]>>;
}

const SEEDED_CONTACTS: ContactDto[] = [
  {
    contactId: 'mock-user-2',
    createdAt: '2026-01-01T00:00:00.000Z',
    // T10 — the real `GET /contacts` now joins `identity.profiles` for this.
    // Without it a saved contact can only be drawn as its UUID, which is the
    // defect the search results beside it never had.
    displayName: 'Nguyễn Hoàng An',
  },
];

/**
 * ADR-007 §4: a mock never appears in a test that claims to exercise the system —
 * those run against `make dev`. It exists so this screen can be built and merged
 * while identity's real HTTP routes are still in flight.
 */
export function createMockContactsService(seed: ContactDto[] = SEEDED_CONTACTS): ContactsService {
  const contacts = [...seed];

  return {
    getContacts: () => Promise.resolve({ ok: true, value: [...contacts] }),
    addContact: (request) => {
      // `null`, not a placeholder: this mock has no profile to resolve, and
      // that is exactly what the real endpoint answers for an id identity has
      // no row for. A screen that reads well here reads well there.
      contacts.push({
        contactId: request.contactId,
        createdAt: new Date().toISOString(),
        displayName: null,
      });
      return Promise.resolve({ ok: true, value: { contactId: request.contactId } });
    },
    removeContact: (contactId) => {
      const index = contacts.findIndex((contact) => contact.contactId === contactId);
      if (index !== -1) contacts.splice(index, 1);
      return Promise.resolve({ ok: true, value: undefined });
    },
    searchUsers: (query) =>
      Promise.resolve({
        ok: true,
        value: [{ id: 'mock-user-3', displayName: `Result for "${query}"` }],
      }),
  };
}

/**
 * Only what `apiCall` needs from `httpClient` — not `Pick<AxiosInstance, …>`, whose
 * methods return the full `AxiosResponse` (status, headers, config…). Naming just the
 * shape used here is what keeps a test double a two-line fake instead of an axios mock.
 * `httpClient` (an `AxiosInstance`) satisfies this structurally.
 */
interface HttpClientLike {
  get<T>(url: string, config?: { params?: Record<string, string> }): Promise<{ data: T }>;
  post<T>(url: string, body?: unknown): Promise<{ data: T }>;
  delete<T>(url: string): Promise<{ data: T }>;
}

/** Talks to identity's real `/contacts` and `/users` routes. Never a second fetch path. */
export function createRealContactsService(client: HttpClientLike = httpClient): ContactsService {
  return {
    getContacts: () => apiCall(() => client.get<ContactDto[]>('/contacts')),
    addContact: (request) => apiCall(() => client.post<AddContactResponse>('/contacts', request)),
    removeContact: (contactId) => apiCall(() => client.delete<void>(`/contacts/${contactId}`)),
    searchUsers: (query) =>
      apiCall(() => client.get<UserSearchResultDto[]>('/users', { params: { q: query } })),
  };
}
