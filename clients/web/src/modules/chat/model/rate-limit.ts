import type { ApiError, ApiResult } from '@web/api';
import { extractRateLimitDetail } from '@web/api';

/**
 * What the client does when the server answers 429 to a send (E06, FR-11.1, D-148).
 *
 * A message the user has typed is never dropped for being sent too fast. The
 * request is held in the send queue's lane, shown as "Retrying…", and sent again
 * with the **same** `clientMsgId` after the wait the server asked for (FR-3.8
 * makes the repeat safe: one row, one `seq`). Holding it *inside* the lane, not
 * after it, is what keeps the order: if message 1 waited outside the queue,
 * message 2 would be tried at once and could be stored first (FR-3.3).
 *
 * Pure: no React, no timers of its own — `sleep` is injected, so the test runs
 * in no time and the loop is proven rather than waited for.
 */

/** Used when a 429 names no wait — API Gateway's own throttle sends neither header nor body. */
export const DEFAULT_RATE_LIMIT_WAIT_MS = 2_000;
export const MIN_RATE_LIMIT_WAIT_MS = 1_000;
/** A fixed window can ask for up to a minute; asking for more than that is a misconfiguration, not a reason to hold a message for an hour. */
export const MAX_RATE_LIMIT_WAIT_MS = 60_000;
/**
 * After this many tries in all the message stops waiting and becomes an
 * ordinary failed send, with the tap-to-retry the user already knows. It is
 * still in the thread, and its text is still there — "never lose a message"
 * holds; what ends is the automatic retrying.
 */
export const MAX_RATE_LIMIT_ATTEMPTS = 5;

/**
 * How long to wait before sending again, or `null` when this error is not a 429
 * (the caller then handles it as it always has). `attempt` is 1 for the first
 * 429. With no wait named, back off 2 s, 4 s, 8 s… so a throttled API
 * Gateway is not hammered at a fixed beat.
 */
export function rateLimitWaitMs(error: ApiError, attempt: number): number | null {
  const detail = extractRateLimitDetail(error);
  if (detail === undefined) return null;
  const wait =
    detail.retryAfterSec !== undefined
      ? detail.retryAfterSec * 1_000
      : DEFAULT_RATE_LIMIT_WAIT_MS * 2 ** Math.max(0, attempt - 1);
  return Math.min(MAX_RATE_LIMIT_WAIT_MS, Math.max(MIN_RATE_LIMIT_WAIT_MS, Math.round(wait)));
}

export interface RateLimitRetryHooks {
  readonly sleep: (ms: number) => Promise<void>;
  /** Called once per 429 that will be retried, before the wait — for "Retrying…" and the toast. */
  readonly onRetrying: (waitMs: number, attempt: number) => void;
  readonly maxAttempts?: number;
}

/**
 * Runs `attemptSend`; on a 429 waits and runs it again, up to `maxAttempts`
 * tries in all. Any other outcome — success, or a failure that is not a 429 —
 * is returned as it is. The last 429 is returned too when attempts run out.
 */
export async function sendRespectingRateLimit<T>(
  attemptSend: () => Promise<ApiResult<T>>,
  hooks: RateLimitRetryHooks,
): Promise<ApiResult<T>> {
  const maxAttempts = hooks.maxAttempts ?? MAX_RATE_LIMIT_ATTEMPTS;
  let result = await attemptSend();
  for (let attempt = 1; !result.ok && attempt < maxAttempts; attempt += 1) {
    const wait = rateLimitWaitMs(result.error, attempt);
    if (wait === null) return result;
    hooks.onRetrying(wait, attempt);
    await hooks.sleep(wait);
    result = await attemptSend();
  }
  return result;
}
