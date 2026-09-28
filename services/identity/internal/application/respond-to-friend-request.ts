import { err, forbidden, notFound, ok, appError, ErrorCode, type AppError, type Result } from '@ott/kernel';
import type { FriendRequest } from '@identity/domain/friend-request.js';
import type { ListedFriendRequest } from './list-friend-requests.js';
import type { Clock, FriendRequestRepository, FriendRequestResponse, ProfileRepository } from './ports.js';
import { viewFriendRequest } from './view-friend-request.js';

export interface RespondToFriendRequestInput {
  readonly callerId: string;
  readonly requestId: string;
  readonly response: FriendRequestResponse;
}

/**
 * D-120: accept or decline (the recipient only), or cancel (the sender only).
 *
 * - Not a party to the request, or no such request: NOT_FOUND — a stranger
 *   learns nothing about someone else's requests.
 * - The wrong party (the sender accepting their own): FORBIDDEN.
 * - Already in the asked-for state: idempotent, the row comes back.
 * - Already answered some other way: CONFLICT.
 */
export const respondToFriendRequest = async (
  ports: { requests: FriendRequestRepository; profiles: ProfileRepository; clock: Clock },
  input: RespondToFriendRequestInput,
): Promise<Result<ListedFriendRequest, AppError>> => {
  const moved = await respond(ports, input);
  if (!moved.ok) return moved;
  return viewFriendRequest(ports.profiles, moved.value, input.callerId);
};

const respond = async (
  ports: { requests: FriendRequestRepository; clock: Clock },
  input: RespondToFriendRequestInput,
): Promise<Result<FriendRequest, AppError>> => {
  const found = await ports.requests.findById(input.requestId);
  if (!found.ok) return found;
  const request = found.value;
  if (request === null || (request.fromUserId !== input.callerId && request.toUserId !== input.callerId)) {
    return err(notFound('friend request'));
  }

  const allowedParty = input.response === 'cancelled' ? request.fromUserId : request.toUserId;
  if (allowedParty !== input.callerId) {
    return err(
      forbidden(
        input.response === 'cancelled'
          ? 'only the sender may cancel a friend request'
          : 'only the recipient may answer a friend request',
      ),
    );
  }

  if (request.status === input.response) return ok(request);
  if (request.status !== 'pending') return err(alreadyAnswered(request));

  const moved = await ports.requests.respond(request.id, input.response, ports.clock.now());
  if (!moved.ok) return moved;
  if (moved.value === null) return err(appError(ErrorCode.Conflict, 'friend request is no longer pending'));
  return ok(moved.value);
};

const alreadyAnswered = (request: FriendRequest): AppError =>
  appError(ErrorCode.Conflict, `friend request is already ${request.status}`);
