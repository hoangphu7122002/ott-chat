import { apiCall, httpClient } from '@web/api';
import type { ApiResult } from '@web/api';
import type {
  AccountDeletionDto,
  AvatarUploadUrlResponse,
  DeleteMyAccountRequest,
  ProfileAvatarUploadUrlRequest,
  ProfileCoverUploadUrlRequest,
  ProfileDto,
  UpdateProfileRequest,
} from '@web/modules/profile/types';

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

  /**
   * `POST /me/avatar/upload-url` (D-122) — a presigned POST for
   * `avatars/users/<me>/<uuid>.webp`. Upload with `uploadToPresignedPost`
   * (`@web/shared/upload`), then `setAvatar(response.key)`.
   */
  getAvatarUploadUrl(request: ProfileAvatarUploadUrlRequest): Promise<ApiResult<AvatarUploadUrlResponse>>;

  /** `PATCH /me { avatarKey }` — the server checks the key is the caller's and exists, then stores its URL. */
  setAvatar(avatarKey: string): Promise<ApiResult<void>>;

  /**
   * `POST /me/cover/upload-url` (D-167) — the same presigned POST, under the same
   * `avatars/users/<me>/` prefix. Upload with `uploadToPresignedPost`, then
   * `setCover(response.key)`. 429 past the per-user cover limit.
   */
  getCoverUploadUrl(request: ProfileCoverUploadUrlRequest): Promise<ApiResult<AvatarUploadUrlResponse>>;

  /** `PATCH /me { coverKey }` — checked like an avatar key, then stored as the cover's URL. Removing a cover is `updateMe({ coverUrl: null })`. */
  setCover(coverKey: string): Promise<ApiResult<void>>;

  /**
   * `POST /me/deletion` (FR-1.10) → 202. 400 when `confirmEmail` is not the
   * caller's email, 409 for an admin account. Idempotent.
   */
  deleteMyAccount(request: DeleteMyAccountRequest): Promise<ApiResult<AccountDeletionDto>>;
}

/** One pixel: what a "set" avatar resolves to in the mock, so an <img> actually loads. */
const MOCK_AVATAR_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

const SEEDED_PROFILE: ProfileDto = {
  id: 'mock-user-1',
  email: 'an@example.com',
  displayName: 'An Nguyen',
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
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
    getAvatarUploadUrl: (request) => {
      const key = `avatars/users/${profile.id}/${crypto.randomUUID()}.webp`;
      return Promise.resolve({
        ok: true,
        value: { url: `mock://upload/${key}`, fields: { key, 'Content-Type': request.contentType }, key },
      });
    },
    // The server's prefix check (D-53, D-122): only the caller's own key. No
    // bucket behind the mock, so the stored URL is a one-pixel data URL that loads.
    setAvatar: (avatarKey) => {
      if (!avatarKey.startsWith(`avatars/users/${profile.id}/`)) {
        return Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: 'not your avatar key' } });
      }
      profile = { ...profile, avatarUrl: MOCK_AVATAR_URL };
      return Promise.resolve({ ok: true, value: undefined });
    },
    getCoverUploadUrl: (request) => {
      const key = `avatars/users/${profile.id}/${crypto.randomUUID()}.webp`;
      return Promise.resolve({
        ok: true,
        value: { url: `mock://upload/${key}`, fields: { key, 'Content-Type': request.contentType }, key },
      });
    },
    setCover: (coverKey) => {
      if (!coverKey.startsWith(`avatars/users/${profile.id}/`)) {
        return Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: 'not your cover key' } });
      }
      profile = { ...profile, coverUrl: MOCK_AVATAR_URL };
      return Promise.resolve({ ok: true, value: undefined });
    },
    deleteMyAccount: (request) => {
      if (request.confirmEmail.trim().toLowerCase() !== profile.email.toLowerCase()) {
        return Promise.resolve({
          ok: false,
          error: { code: 'VALIDATION', message: 'confirmEmail does not match', status: 400 },
        });
      }
      return Promise.resolve({
        ok: true,
        value: {
          status: 'pending',
          steps: { chat: 'pending', analytics: 'pending', notification: 'pending', media: 'pending' },
          blockedReason: null,
          requestedAt: new Date().toISOString(),
          completedAt: null,
          requestedBy: 'self',
        },
      });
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
  post<T>(url: string, body?: unknown): Promise<{ data: T }>;
  patch<T>(url: string, body?: unknown): Promise<{ data: T }>;
}

/** Talks to identity's real `/me` route. Never a second fetch path — always `httpClient`/`apiCall`. */
export function createRealProfileService(client: HttpClientLike = httpClient): ProfileService {
  return {
    getMe: () => apiCall(() => client.get<ProfileDto>('/me')),
    updateMe: (request) => apiCall(() => client.patch<void>('/me', request)),
    getAvatarUploadUrl: (request) =>
      apiCall(() => client.post<AvatarUploadUrlResponse>('/me/avatar/upload-url', request)),
    setAvatar: (avatarKey) =>
      apiCall(() => client.patch<void>('/me', { avatarKey } satisfies UpdateProfileRequest)),
    getCoverUploadUrl: (request) =>
      apiCall(() => client.post<AvatarUploadUrlResponse>('/me/cover/upload-url', request)),
    setCover: (coverKey) =>
      apiCall(() => client.patch<void>('/me', { coverKey } satisfies UpdateProfileRequest)),
    deleteMyAccount: (request) => apiCall(() => client.post<AccountDeletionDto>('/me/deletion', request)),
  };
}

/** What `PATCH /me` does to a profile — absent fields stay as they were. Shared by the mock and the cache update. */
export function applyProfileUpdate(profile: ProfileDto, request: UpdateProfileRequest): ProfileDto {
  return {
    ...profile,
    ...(request.displayName !== undefined && { displayName: request.displayName.trim() }),
    ...(request.avatarUrl !== undefined && { avatarUrl: request.avatarUrl }),
    ...(request.coverUrl !== undefined && { coverUrl: request.coverUrl }),
    ...(request.showReadReceipts !== undefined && { showReadReceipts: request.showReadReceipts }),
    ...(request.showLastSeen !== undefined && { showLastSeen: request.showLastSeen }),
  };
}
