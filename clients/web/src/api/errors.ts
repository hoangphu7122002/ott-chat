import { ErrorCode } from '@ott/kernel';

/**
 * The server answers every failure with one envelope — `platform/src/http/respond.ts`
 * builds it, and `STATUS_BY_CODE` there is what keeps two services from disagreeing
 * about what a 409 means. This is the client half of that contract.
 */
export interface ApiError {
  readonly code: string;
  readonly message: string;
  /** Absent when the request never reached the server. */
  readonly status?: number;
}

interface ErrorEnvelope {
  readonly error?: { readonly code?: unknown; readonly message?: unknown };
}

const asString = (value: unknown, fallback: string): string =>
  typeof value === 'string' && value.length > 0 ? value : fallback;

/**
 * Turns anything axios can reject with into one shape.
 *
 * Note what a transport failure becomes: `NETWORK`, not `INTERNAL`. "The server
 * said no" and "the server was never reached" need different words, because only
 * one of them is worth retrying — a distinction the 8 fallacies of distributed
 * computing say applications get wrong by default.
 */
export function toApiError(cause: unknown): ApiError {
  // `httpClient`'s response interceptor already rejects with an `ApiError`, and
  // `apiCall` then passes that rejection through here a second time. Without
  // this, the second pass found no `.response` on it and turned every server
  // answer — a 403 with its reason, a 404 — into `NETWORK`, so no screen could
  // ever tell "refused" from "unreachable".
  if (isApiError(cause)) return cause;

  const response = (cause as { response?: { status?: number; data?: ErrorEnvelope } }).response;

  if (response === undefined) {
    return { code: 'NETWORK', message: 'Could not reach the server.' };
  }

  const envelope = response.data?.error;
  const base = {
    code: asString(envelope?.code, ErrorCode.Internal),
    message: asString(envelope?.message, 'Something went wrong.'),
  };

  // `exactOptionalPropertyTypes` is on: an optional property is absent or a
  // number, never present-and-undefined. That is the point of the flag.
  return response.status === undefined ? base : { ...base, status: response.status };
}

/**
 * Already converted. An `AxiosError` also has string `code` and `message`
 * (`ERR_NETWORK`, …), so it is told apart by the flag axios sets on it.
 */
function isApiError(cause: unknown): cause is ApiError {
  if (typeof cause !== 'object' || cause === null) return false;
  const candidate = cause as {
    code?: unknown;
    message?: unknown;
    isAxiosError?: unknown;
    response?: unknown;
  };
  return (
    typeof candidate.code === 'string' &&
    typeof candidate.message === 'string' &&
    candidate.isAxiosError !== true &&
    candidate.response === undefined
  );
}
