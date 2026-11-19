/**
 * The one failure shape. The server answers every failure with
 * `{ error: { code, message } }` (`platform/src/http/respond.ts`); this is the
 * client half. A transport failure is `NETWORK` with no `status`: "refused" and
 * "never reached" need different words.
 */
export interface ApiError {
  readonly code: string;
  readonly message: string;
  /** Absent when the request never reached the server. */
  readonly status?: number;
  /** `error.detail.reason`, when the server named one (e.g. `SUPERADMIN_PROTECTED`, D-161). */
  readonly reason?: string;
}

export type ApiResult<T> = { ok: true; value: T } | { ok: false; error: ApiError };

const asString = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.length > 0 ? value : fallback;

export function toApiError(cause: unknown): ApiError {
  const response = (
    cause as {
      response?: {
        status?: number;
        data?: { error?: { code?: unknown; message?: unknown; detail?: { reason?: unknown } } };
      };
    }
  ).response;

  if (response === undefined) return { code: 'NETWORK', message: 'Could not reach the server.' };

  const envelope = response.data?.error;
  const reason = envelope?.detail?.reason;
  const base: ApiError = {
    code: asString(envelope?.code, 'INTERNAL'),
    message: asString(envelope?.message, 'Something went wrong.'),
    ...(typeof reason === 'string' && reason.length > 0 ? { reason } : {}),
  };
  // `exactOptionalPropertyTypes`: the property is absent or a number, never `undefined`.
  return response.status === undefined ? base : { ...base, status: response.status };
}

export class ApiResultError extends Error {
  constructor(readonly apiError: ApiError) {
    super(apiError.message);
    this.name = 'ApiResultError';
  }
}

/** The bridge to TanStack Query, whose functions throw so `isError` populates. */
export function unwrapApiResult<T>(result: ApiResult<T>): T {
  if (!result.ok) throw new ApiResultError(result.error);
  return result.value;
}
