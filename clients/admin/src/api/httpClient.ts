import axios from 'axios';
import { getConfig } from '@admin/configs/env.config';
import { authSession } from '@admin/modules/auth/services/authSession';
import { toApiError } from './errors';
import type { ApiResult } from './errors';

/**
 * One HTTP client. Attaches the access token (from the supabase session, which
 * refreshes it itself) and turns every failure into an `ApiResult`. The base URL
 * is the relative `/api/v1`: same origin in production, Vite's proxy in dev.
 */
export const httpClient = axios.create({
  baseURL: getConfig().apiBaseUrl,
  headers: { 'Content-Type': 'application/json' },
});

httpClient.interceptors.request.use(async (request) => {
  const token = await authSession.getAccessToken();
  if (token !== null) request.headers.Authorization = `Bearer ${token}`;
  return request;
});

export async function apiCall<T>(run: () => Promise<{ data: T }>): Promise<ApiResult<T>> {
  try {
    const response = await run();
    return { ok: true, value: response.data };
  } catch (cause) {
    return { ok: false, error: toApiError(cause) };
  }
}
