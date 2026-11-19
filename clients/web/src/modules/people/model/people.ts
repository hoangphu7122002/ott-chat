import { ErrorCode } from '@ott/kernel';
import type { ApiError } from '@web/api';
import { apiErrorText } from '@web/api';
import type { FailureText } from '@web/shared/i18n';
import { BLOCKED_REASON, NOT_FRIENDS_REASON } from '@web/modules/people/types';
import type { FriendRequestDto, FriendshipState } from '@web/modules/people/types';

/**
 * The client-side rules of the people screens (release #11, C3, D-120). Pure:
 * no React, no network — each rule is a unit test rather than a screenshot.
 */

export type ProfileAction =
  | 'addFriend'
  | 'cancelRequest'
  | 'acceptRequest'
  | 'declineRequest'
  | 'message'
  | 'unfriend'
  | 'block'
  | 'unblock';

/**
 * What a person's profile offers, by the friendship between you, in the order
 * it is drawn. Block is always there unless you already blocked them, in which
 * case Unblock is the only thing there is to do: a block ends the friendship
 * for good (D-120), so nothing else would succeed.
 */
export function profileActions(state: FriendshipState): readonly ProfileAction[] {
  switch (state) {
    case 'none':
      return ['addFriend', 'block'];
    case 'outgoing':
      return ['cancelRequest', 'block'];
    case 'incoming':
      return ['acceptRequest', 'declineRequest', 'block'];
    case 'friends':
      return ['message', 'unfriend', 'block'];
    case 'blocked_by_me':
      return ['unblock'];
  }
}

/**
 * `GET /users/:id` says *that* there is a pending request, not *which*: the
 * profile needs its id to accept, decline or cancel it. Pending only, so a
 * declined request from last week never answers for today's.
 */
export function pendingRequestWith(
  requests: readonly FriendRequestDto[] | undefined,
  userId: string,
): FriendRequestDto | undefined {
  return requests?.find(
    (request) =>
      request.status === 'pending' && (request.fromUserId === userId || request.toUserId === userId),
  );
}

/** The nav entry's badge for incoming requests: nothing at zero, capped at `99+`. */
export function incomingBadge(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(Math.floor(count));
}

/**
 * The block refusal (D-120): 403 with `detail.reason === BLOCKED_REASON`. The
 * status and the reason both, so neither another 403 nor a stray `reason` on
 * some other status reads as a block.
 */
export function isBlockedRefusal(error: ApiError): boolean {
  return error.status === 403 && error.detail?.reason === BLOCKED_REASON;
}

/**
 * D-159, BUG-001: chat refuses a direct conversation, and a send into one,
 * between people who are not friends — 403 with `detail.reason === NOT_FRIENDS_REASON`.
 */
export function isNotFriendsRefusal(error: ApiError): boolean {
  return error.status === 403 && error.detail?.reason === NOT_FRIENDS_REASON;
}

/**
 * What a person row in the search results offers (BUG-001, D-159): Message
 * only for a friend, because the server refuses it for anyone else; everyone
 * else gets Add, or what the last Add came back as. `requestStatus` is that
 * answer — `'accepted'` means they had already asked you, so you are friends now.
 */
export type SearchRowOffer =
  | { readonly message: true; readonly add: 'friends' }
  | { readonly message: false; readonly add: 'add' | 'requestSent' };

export function searchRowOffer(
  isFriend: boolean,
  requestStatus: FriendRequestDto['status'] | undefined,
): SearchRowOffer {
  if (isFriend || requestStatus === 'accepted') return { message: true, add: 'friends' };
  return { message: false, add: requestStatus === undefined ? 'add' : 'requestSent' };
}

/**
 * Is `userId` the signed-in user (BUG-006)? One predicate for every screen that
 * shows a person — the profile page and the search results — so none of them
 * offers Message or Add on yourself, which the server always refuses.
 */
export function isSelf(currentUserId: string | null | undefined, userId: string): boolean {
  return currentUserId !== null && currentUserId !== undefined && currentUserId === userId;
}

/**
 * The words for a failure that may be a block. The refusal is deliberately the
 * same either way round, so the sentence is too: it never says who blocked
 * whom, and it replaces the server's own message rather than quoting it.
 */
export function blockAwareErrorText(error: ApiError): FailureText {
  if (isBlockedRefusal(error)) return { key: 'people.blockedNotice' };
  if (isNotFriendsRefusal(error)) return { key: 'people.notFriendsNotice' };
  // BUG-006: INVALID is the server refusing an action that can never work (yourself,
  // say) in its own English; the person gets a sentence in their language instead.
  if (error.code === ErrorCode.Invalid) return { key: 'people.invalidNotice' };
  return apiErrorText(error);
}

/**
 * BUG-005: the words for a failed people action. 404 and 409 on a friend request
 * mean the row the screen held is gone or no longer pending (cancelled, answered,
 * or cancelled and re-sent under a new id). The hook has already re-read the
 * list, so the sentence says that instead of quoting the server's English.
 * Everything else is `blockAwareErrorText`.
 */
export function peopleActionErrorText(error: ApiError): FailureText {
  if (error.status === 404 || error.status === 409) return { key: 'people.requestChanged' };
  return blockAwareErrorText(error);
}
