import { appError, ErrorCode, type AppError } from '@ott/kernel';

/** The `detail.reason` of a refusal between people who are not friends (D-157). */
export const NOT_FRIENDS_REASON = 'NOT_FRIENDS';

/**
 * D-157: a direct conversation can only be opened, or written in, between
 * friends. 403 FORBIDDEN, `detail.reason: 'NOT_FRIENDS'` — a different reason
 * from `BLOCKED` (D-120) because it tells the caller what to do next: send a
 * friend request. A block is checked first, so a blocker is never revealed.
 */
export const notFriendsError = (): AppError =>
  appError(ErrorCode.Forbidden, 'you can only message friends', { reason: NOT_FRIENDS_REASON });
