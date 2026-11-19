import { appError, err, ErrorCode, ok, type AppError, type Result } from '@ott/kernel';
import { notFriendsError } from '@chat/domain/friendship.js';
import type { Conversation } from '@chat/domain/conversation.js';
import type { FriendshipChecker } from './ports.js';

/**
 * D-157: a **send** into a direct conversation between two people who are not
 * (or are no longer) friends is refused, 403 `NOT_FRIENDS`. A group is never
 * checked. The conversation and its history stay readable — only new content
 * is refused — and sending resumes the moment they are friends again.
 *
 * Called **after** `refuseAcrossBlock`: a block ends the friendship, so a
 * blocked pair must hear `BLOCKED` (the same either way), never `NOT_FRIENDS`.
 *
 * `friends` absent **fails closed** for a direct conversation, as blocks do.
 */
export const refuseOutsideFriendship = async (
  friends: FriendshipChecker | undefined,
  conversation: Conversation,
  senderId: string,
): Promise<Result<void, AppError>> => {
  if (conversation.directKey === null) return ok(undefined);

  const [a, b] = conversation.directKey.split(':');
  const peer = a === senderId ? b : b === senderId ? a : undefined;
  if (peer === undefined) return ok(undefined); // not one of the pair: membership has already refused

  if (friends === undefined) {
    return err(appError(ErrorCode.Internal, 'friendship check is not configured in this environment'));
  }
  const areFriends = await friends.friendsBetween(senderId, peer);
  if (!areFriends.ok) return areFriends;
  return areFriends.value ? ok(undefined) : err(notFriendsError());
};
