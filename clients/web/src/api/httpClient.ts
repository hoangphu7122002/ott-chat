import axios from 'axios';
import type { AxiosError, AxiosInstance, InternalAxiosRequestConfig } from 'axios';
import { getConfig } from '@web/configs';
import { LocalStorageTokenStorage } from '@web/modules/auth/services/tokenStorage';
import type { TokenStorage } from '@web/modules/auth/services/tokenStorage';
import { refreshAccessToken } from '@web/modules/auth/services/refreshAccessToken';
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
/** Returns a fresh access token, or `null` when the session cannot be refreshed. */
export type RefreshAccessToken = () => Promise<string | null>;

/** Marks a request already retried after a refresh, so a second 401 is final rather than a loop. */
type RetriableConfig = InternalAxiosRequestConfig & { _retriedAfterRefresh?: boolean };

export function createHttpClient(
  tokenStorage: TokenStorage = new LocalStorageTokenStorage(),
  refresh: RefreshAccessToken = refreshAccessToken,
): AxiosInstance {
  const client = axios.create({
    baseURL: getConfig().apiBaseUrl,
    headers: { 'Content-Type': 'application/json' },
  });

  client.interceptors.request.use(async (request) => {
    const token = await tokenStorage.get();
    if (token !== null) request.headers.Authorization = `Bearer ${token}`;
    return request;
  });

  // FR-1.8 / UC-01 3a: a 401 means the access token is expired (or otherwise
  // no longer accepted). Refresh it once, store it, and replay the request
  // with it — so the user never sees a failure for what is routine token
  // rotation. Concurrent 401s share one refresh rather than racing several.
  let refreshing: Promise<string | null> | null = null;
  const refreshOnce = (): Promise<string | null> => {
    refreshing ??= refresh()
      .then(async (token) => {
        if (token !== null) await tokenStorage.set(token);
        return token;
      })
      .catch(() => null)
      .finally(() => {
        refreshing = null;
      });
    return refreshing;
  };

  // Rejects with an ApiError, never an AxiosError: nothing downstream should
  // have to know which HTTP library this is.
  client.interceptors.response.use(
    (response) => response,
    async (cause: unknown) => {
      const axiosError = cause as Partial<AxiosError>;
      const config = axiosError.config as RetriableConfig | undefined;
      if (
        axiosError.response?.status === 401 &&
        config !== undefined &&
        config._retriedAfterRefresh !== true
      ) {
        const token = await refreshOnce();
        if (token !== null) {
          config._retriedAfterRefresh = true;
          config.headers.Authorization = `Bearer ${token}`;
          return client.request(config);
        }
      }
      return Promise.reject(toApiError(cause));
    },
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
