import type { ApiError } from './errors';
import type { ApiResult } from './httpClient';

/**
 * `ApiResult` (`httpClient.ts`) is the honest shape for a service call — a failure
 * is a value the caller must handle, not an exception it can forget to catch.
 * TanStack Query's model is the opposite: a query/mutation function throws so
 * `isError`/`error` populate. This is the one bridge between the two, shared by
 * every module's hooks, so a hook consumer gets ordinary Query ergonomics without
 * each module writing its own copy.
 *
 * Throws `ApiResultError` — a real `Error` (has `.message`, `instanceof Error`,
 * a stack) that also carries the original `ApiError` (`.apiError`, with `.code`),
 * so a screen that wants the code can still get it.
 */
export class ApiResultError extends Error {
  constructor(readonly apiError: ApiError) {
    super(apiError.message);
    this.name = 'ApiResultError';
  }
}

export function unwrapApiResult<T>(result: ApiResult<T>): T {
  if (!result.ok) throw new ApiResultError(result.error);
  return result.value;
}
