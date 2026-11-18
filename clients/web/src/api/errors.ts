import { ErrorCode } from '@ott/kernel';
import type { FailureText } from '@web/shared/i18n';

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
  /**
   * Set when `message` is **this client's own** fallback sentence rather than
   * something the server said (T22). A view translates those two and quotes
   * everything else — see `apiErrorText`. It is a flag rather than a comparison
   * against the fallback text, because the day someone edits that text, a
   * comparison starts silently answering "the server said this".
   */
  readonly clientText?: 'network' | 'unknown';
  /**
   * The envelope's machine-readable `detail`, when the server sent an object
   * (release #11, C3). A 403 alone cannot tell a block from any other refusal;
   * `detail.reason` (`BLOCKED_REASON`) can. Absent when the server sent none.
   */
  readonly detail?: ApiErrorDetail;
}

/** Only `reason` is named: it is the one field a screen branches on today. */
export interface ApiErrorDetail {
  readonly reason?: string;
  readonly [key: string]: unknown;
}

interface ErrorEnvelope {
  readonly error?: { readonly code?: unknown; readonly message?: unknown; readonly detail?: unknown };
}

function asDetail(value: unknown): ApiErrorDetail | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  // A non-string `reason` is not a reason: dropped rather than trusted.
  if (record['reason'] !== undefined && typeof record['reason'] !== 'string') {
    return Object.fromEntries(Object.entries(record).filter(([key]) => key !== 'reason'));
  }
  return record as ApiErrorDetail;
}

/**
 * E06 (FR-11.1): a 429 carries its wait in the `Retry-After` header and, from our
 * own services, also in `detail.retryAfterSec`. Take the header when the body
 * did not say, so any layer that answers 429 with only the header (a proxy, a
 * future service) still tells the client how long to wait. API Gateway's own
 * throttle sends neither; callers then fall back to a short default.
 */
function withRetryAfterHeader(
  detail: ApiErrorDetail | undefined,
  status: number | undefined,
  headers: Record<string, unknown> | undefined,
): ApiErrorDetail | undefined {
  if (status !== 429 || headers === undefined) return detail;
  if (typeof detail?.['retryAfterSec'] === 'number') return detail;
  const raw = headers['retry-after'] ?? headers['Retry-After'];
  const seconds = typeof raw === 'string' ? Number(raw) : typeof raw === 'number' ? raw : Number.NaN;
  if (!Number.isFinite(seconds) || seconds < 0) return detail;
  return { ...detail, retryAfterSec: seconds };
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

  const response = (
    cause as {
      response?: { status?: number; data?: ErrorEnvelope; headers?: Record<string, unknown> };
    }
  ).response;

  if (response === undefined) {
    return { code: 'NETWORK', message: 'Could not reach the server.', clientText: 'network' };
  }

  const envelope = response.data?.error;
  const hasServerMessage = typeof envelope?.message === 'string' && envelope.message.length > 0;
  const detail = withRetryAfterHeader(asDetail(envelope?.detail), response.status, response.headers);
  const base = {
    code: asString(envelope?.code, ErrorCode.Internal),
    message: asString(envelope?.message, 'Something went wrong.'),
    ...(hasServerMessage ? {} : { clientText: 'unknown' as const }),
    ...(detail === undefined ? {} : { detail }),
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

/**
 * What to put on screen for an `ApiError`, as a `FailureText` the view resolves
 * (T22).
 *
 * The rule is one line long and worth stating: **text the server sent is the
 * server's words and is shown as they are; text this client invented is ours
 * and is translated.** A moderation refusal explains *why* (FR-7.2) — inventing
 * a Vietnamese paraphrase of it would be inventing a different message, and the
 * server is the only thing that knows what it actually refused.
 */
export function apiErrorText(error: ApiError): FailureText {
  if (error.clientText === 'network') return { key: 'error.network' };
  if (error.clientText === 'unknown') return { key: 'error.unknown' };
  return { text: error.message };
}

export type RateLimitScope = 'user_daily' | 'global_daily' | 'global_monthly';

export interface RateLimitDetail {
  readonly retryAfterSec?: number;
  readonly resetAt?: string;
  readonly scope?: RateLimitScope;
}

/**
 * Extracts structured rate-limit metadata (`retryAfterSec`, `resetAt`, `scope`)
 * from an `ApiError` produced by the AI or chat API (FR-10.1, D-142).
 * Returns `undefined` for non-rate-limit errors so callers only branch on 429s.
 */
export function extractRateLimitDetail(error: ApiError): RateLimitDetail | undefined {
  if (error.code !== ErrorCode.RateLimited && error.status !== 429) {
    return undefined;
  }

  const detail = error.detail;
  if (detail === undefined) return {};

  const rawRetryAfter = detail['retryAfterSec'];
  const rawResetAt = detail['resetAt'];
  const rawScope = detail['scope'];

  const retryAfterSec =
    typeof rawRetryAfter === 'number' && Number.isFinite(rawRetryAfter) && rawRetryAfter >= 0
      ? rawRetryAfter
      : undefined;
  const resetAt =
    typeof rawResetAt === 'string' && rawResetAt.length > 0 && !Number.isNaN(Date.parse(rawResetAt))
      ? rawResetAt
      : undefined;
  const scope: RateLimitScope | undefined =
    rawScope === 'user_daily' || rawScope === 'global_daily' || rawScope === 'global_monthly'
      ? rawScope
      : undefined;

  return {
    ...(retryAfterSec !== undefined ? { retryAfterSec } : {}),
    ...(resetAt !== undefined ? { resetAt } : {}),
    ...(scope !== undefined ? { scope } : {}),
  };
}
