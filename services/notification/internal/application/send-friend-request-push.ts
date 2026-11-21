import { ok, type AppError, type Result } from '@ott/kernel';
import type { FriendshipChangedEvent } from '@identity/contract/events/friendship-changed.js';
import { buildFriendRequestPush } from '@notification/domain/push-message.js';
import { deliverPush, type DeliverPushPorts } from './deliver-push.js';

/** `identity.friend_requests.status` of a request nobody has answered. */
const PENDING = 'pending';

/**
 * FR-1.6, FR-8.7, D-193 — "<name> sent you a friend request", from the `FriendshipChanged` snapshot
 * identity already publishes (D-159). Only a **new** request is news: the snapshot is `pending` and
 * not deleted. Its acceptance, its refusal and an unfriending are snapshots of the same row with
 * another status, and tell nobody anything. Identity refuses a request across a block (D-120), so
 * there is no block to check here.
 */
export async function sendFriendRequestPush(
  ports: DeliverPushPorts,
  event: FriendshipChangedEvent,
): Promise<Result<void, AppError>> {
  if (event.status !== PENDING || event.deletedAt !== null) return ok(undefined);
  return deliverPush(ports, event.eventId, [
    {
      userId: event.toUserId,
      choices: [
        {
          type: 'social',
          build: () =>
            buildFriendRequestPush({
              fromName: event.fromDisplayName,
              requestId: event.requestId,
              fromUserId: event.fromUserId,
            }),
        },
      ],
    },
  ]);
}
