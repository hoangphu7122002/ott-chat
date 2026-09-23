import axios from 'axios';
import type { AxiosInstance } from 'axios';
import { getConfig } from '@web/configs';
import { LocalStorageTokenStorage } from '@web/modules/auth/services/tokenStorage';
import type { TokenStorage } from '@web/modules/auth/services/tokenStorage';
import { toApiError } from './errors';
import type { ApiError } from './errors';

/**
 * One HTTP client for the whole app (ADR-007 §3). Two things it does that every
 * caller would otherwise repeat, and one of them would eventually forget:
 *
 *  1. attaches the access token — read through `TokenStorage`, never
 *     `localStorage` directly (D-97), so the packaged build can swap in a secure
 *     store without touching a single call site
 *  2. turns every failure into one `ApiError` shape, so no screen parses an
 *     error envelope by hand
 *
 * The base URL is relative by default (`/api/v1`). That is same-origin in
 * production because CloudFront makes it so, and same-origin in development
 * because Vite proxies it — D-96, and the reason no CORS configuration exists.
 */
export function createHttpClient(tokenStorage: TokenStorage = new LocalStorageTokenStorage()): AxiosInstance {
  const client = axios.create({
    baseURL: getConfig().apiBaseUrl,
    headers: { 'Content-Type': 'application/json' },
  });

  client.interceptors.request.use(async (request) => {
    const token = await tokenStorage.get();
    if (token !== null) request.headers.Authorization = `Bearer ${token}`;
    return request;
  });

  // Rejects with an ApiError, never an AxiosError: nothing downstream should
  // have to know which HTTP library this is.
  client.interceptors.response.use(
    (response) => response,
    (cause: unknown) => Promise.reject(toApiError(cause)),
  );

  return client;
}

export const httpClient = createHttpClient();

/**
 * The shape every service method returns.
 *
 * Deliberately the same discriminated union the backend uses for `Result`, so a
 * failure is a value a screen must handle rather than an exception it can forget
 * to catch. `apiCall` is the only place that turns a rejection into one.
 */
export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

export async function apiCall<T>(run: () => Promise<{ data: T }>): Promise<ApiResult<T>> {
  try {
    const response = await run();
    return { ok: true, value: response.data };
  } catch (cause) {
    return { ok: false, error: toApiError(cause) };
  }
}
