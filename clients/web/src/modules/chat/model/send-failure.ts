import type { ApiError } from '@web/api';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { isBlockedRefusal, isNotFriendsRefusal } from '@web/modules/people/model/people';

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
  /**
   * Ours to translate (`{ key }`) or the server's to quote (`{ text }`) — see
   * `FailureText`. "Failed to send" is this client deciding that a transport
   * failure needs a sentence; a moderation refusal's wording is the server's.
   */
  readonly reason: FailureText;
  readonly retryable: boolean;
}

const RETRYABLE_STATUSES = new Set([401, 408]);

export function describeSendFailure(error: ApiError): SendFailure {
  if (error.status === undefined) return { reason: { key: 'bubble.failed' }, retryable: true };
  // D-120: a block is refused the same either way round, so the sentence is
  // ours and neutral, never the server's words and never "X blocked you".
  if (isBlockedRefusal(error)) return { reason: { key: 'people.blockedNotice' }, retryable: false };
  // D-157: not friends (any more) — nothing to retry; the way forward is a friend request.
  if (isNotFriendsRefusal(error)) return { reason: { key: 'people.notFriendsNotice' }, retryable: false };
  // E06 (D-148): reached only when the automatic retries in `rate-limit.ts` ran
  // out. The message is intact and the same request can still go — slow down,
  // then tap Retry.
  if (error.status === 429) return { reason: { key: 'send.rateLimited' }, retryable: true };
  if (error.status >= 500 || RETRYABLE_STATUSES.has(error.status)) {
    return { reason: { key: 'bubble.failed' }, retryable: true };
  }
  return { reason: apiErrorText(error), retryable: false };
}
