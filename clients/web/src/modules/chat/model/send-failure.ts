import type { ApiError } from '@web/api';

/**
 * What the sender is told when a send fails, and whether "Retry" can help.
 *
 * Two kinds of failure look identical as a red bubble and are opposite in what
 * the user should do next. The server was never reached, or failed on its own
 * side → the same request may well succeed, so offer a retry with the same
 * `clientMsgId` (FR-3.8). The server read the message and refused it — tier-1
 * moderation's 403 (FR-7.2, D-116), a 400 for an invalid body, a 403 for a
 * non-member — → resending the identical request can only be refused again,
 * and the only useful thing is the server's own reason.
 */
export interface SendFailure {
  readonly reason: string;
  readonly retryable: boolean;
}

const RETRYABLE_STATUSES = new Set([401, 408, 429]);

export function describeSendFailure(error: ApiError): SendFailure {
  if (error.status === undefined) return { reason: 'Failed to send', retryable: true };
  if (error.status >= 500 || RETRYABLE_STATUSES.has(error.status)) {
    return { reason: 'Failed to send', retryable: true };
  }
  return { reason: error.message, retryable: false };
}
