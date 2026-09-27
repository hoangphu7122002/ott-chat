import { apiCall, httpClient } from '@web/api';
import type { ApiResult } from '@web/api';
import type { ProfileDto, UpdateProfileRequest } from '@web/modules/profile/types';

/**
 * What the profile screen needs from identity. Built from `@identity/contract/api`
 * types (ADR-007 §4) — both implementations below satisfy this same interface, so a
 * server-side shape change fails the mock at compile time instead of silently.
 *
 * Returns `ApiResult`, the same shape `httpClient.ts` documents for every service
 * method: a failure is a value the caller must handle, not an exception it can
 * forget to catch.
 */
export interface ProfileService {
  getMe(): Promise<ApiResult<ProfileDto>>;
  updateMe(request: UpdateProfileRequest): Promise<ApiResult<void>>;
}

const SEEDED_PROFILE: ProfileDto = {
  id: 'mock-user-1',
  email: 'an@example.com',
  displayName: 'An Nguyen',
  avatarUrl: null,
};

/**
 * ADR-007 §4: a mock never appears in a test that claims to exercise the system —
 * those run against `make dev`. It exists so this screen can be built and merged
 * while identity's real HTTP route is still in flight.
 */
export function createMockProfileService(seed: ProfileDto = SEEDED_PROFILE): ProfileService {
  let profile = seed;

  return {
    getMe: () => Promise.resolve({ ok: true, value: profile }),
    updateMe: (request) => {
      profile = applyProfileUpdate(profile, request);
      return Promise.resolve({ ok: true, value: undefined });
    },
  };
}

/**
 * Only what `apiCall` needs from `httpClient` — not `Pick<AxiosInstance, …>`, whose
 * `get`/`patch` return the full `AxiosResponse` (status, headers, config…). Naming just
 * the shape used here is what keeps a test double a two-line fake instead of an axios
 * mock. `httpClient` (an `AxiosInstance`) satisfies this structurally.
 */
interface HttpClientLike {
  get<T>(url: string): Promise<{ data: T }>;
  patch<T>(url: string, body?: unknown): Promise<{ data: T }>;
}

/** Talks to identity's real `/me` route. Never a second fetch path — always `httpClient`/`apiCall`. */
export function createRealProfileService(client: HttpClientLike = httpClient): ProfileService {
  return {
    getMe: () => apiCall(() => client.get<ProfileDto>('/me')),
    updateMe: (request) => apiCall(() => client.patch<void>('/me', request)),
  };
}

/** What `PATCH /me` does to a profile — absent fields stay as they were. Shared by the mock and the cache update. */
export function applyProfileUpdate(profile: ProfileDto, request: UpdateProfileRequest): ProfileDto {
  return {
    ...profile,
    ...(request.displayName !== undefined && { displayName: request.displayName.trim() }),
    ...(request.avatarUrl !== undefined && { avatarUrl: request.avatarUrl }),
  };
}
