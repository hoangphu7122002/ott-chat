/**
 * One friend request, after a change (D-159). A snapshot of the row: the pair
 * are friends exactly when `status` is `accepted` and `deletedAt` is null.
 * `chat` keeps a copy to refuse a direct conversation or message between people
 * who are not friends.
 *
 * Keyed by `requestId`, not by the pair: a pair can hold several rows over time
 * (declined, then asked again), and each snapshot is applied newest-wins.
 */
export interface FriendshipChangedEvent {
  readonly type: 'FriendshipChanged';
  readonly eventId: string;
  readonly occurredAt: string;
  readonly requestId: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly status: string;
  readonly deletedAt: string | null;
}
