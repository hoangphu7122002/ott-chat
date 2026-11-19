/**
 * Other people: their profile, friendship and blocking (D-120) — release #11, T0.
 *
 * Replaces the one-way contact list with Zalo's model: a friend is someone who
 * **accepted** a request. `GET /api/v1/contacts` keeps its shape and now lists
 * friends, so FR-1.6 ("after adding, the person appears in the contact list")
 * holds once the request is accepted. Existing one-way contacts migrate to
 * outgoing requests.
 */

export type FriendshipState =
  | 'none'
  | 'outgoing' // I asked; they have not answered
  | 'incoming' // they asked me
  | 'friends'
  | 'blocked_by_me'; // never "blocked me": a block is not announced to the blocked person

/**
 * `GET /api/v1/users/:id` — what anyone signed in may see about another user.
 * Never the email (FR-1.5).
 */
export interface UserProfileDto {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /** D-167. The profile cover, shown to whoever may see the profile, exactly as the avatar is. */
  readonly coverUrl: string | null;
  readonly friendship: FriendshipState;
}

/**
 * `POST /api/v1/friend-requests` `{ userId }` → 201 `FriendRequestDto`. Idempotent per pair:
 * already asked or already friends returns the existing row; if they already
 * asked you, their request comes back **accepted**.
 */
export interface SendFriendRequest {
  readonly userId: string;
}

export interface FriendRequestDto {
  readonly id: string;
  readonly fromUserId: string;
  readonly toUserId: string;
  readonly status: 'pending' | 'accepted' | 'declined' | 'cancelled';
  readonly createdAt: string;
  /** The other person, resolved for display: the sender for incoming, the recipient for outgoing. */
  readonly other: { readonly id: string; readonly displayName: string; readonly avatarUrl: string | null };
}

/**
 * `GET /api/v1/friend-requests?direction=incoming|outgoing` (pending only);
 * `POST /api/v1/friend-requests/:id/accept` | `/decline` (recipient only) |
 * `/cancel` (sender only); `DELETE /api/v1/friends/:userId` unfriends.
 */
export type FriendRequestDirection = 'incoming' | 'outgoing';

/**
 * `PUT /api/v1/blocks/:userId` / `DELETE /api/v1/blocks/:userId`; `GET /api/v1/blocks`.
 * A block ends any friendship and pending request between the two. While it
 * stands, the blocked user cannot send the blocker a friend request, open a
 * direct conversation with them, or send in an existing one: 403
 * `{ error: { code: 'FORBIDDEN', message, detail: { reason: 'BLOCKED' } } }`
 * (`BLOCKED_REASON`), the same answer either way round, so nobody learns
 * they were blocked by probing. Groups are unaffected, as in Zalo.
 *
 * The blocker is refused the same way until they unblock. A block ends the
 * friendship for good: unblocking does not restore it.
 */
export const BLOCKED_REASON = 'BLOCKED';

export interface BlockedUserDto {
  readonly userId: string;
  readonly displayName: string;
  readonly blockedAt: string;
}

/**
 * `GET /api/v1/people/suggestions?limit=20` (D-160, FR-1.15) — "people you may
 * know": friends of the caller's friends, most mutual friends first.
 *
 * Never someone the caller is already friends with or has a pending request
 * with (either direction), never anyone blocked either way, never the caller,
 * never a deleted account. Mutual friends only: nothing about presence,
 * contacts imported from elsewhere or conversations. `limit` is 1..50
 * (default 20). Never the email (FR-1.5).
 */
export interface PersonSuggestionDto {
  readonly id: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /** How many of the caller's friends are also this person's friends; always >= 1. */
  readonly mutualCount: number;
}

/**
 * `POST /api/v1/me/avatar/upload-url` → presigned POST for
 * `avatars/users/<me>/<uuid>.webp`, then `PATCH /api/v1/me { avatarKey }`
 * (D-122). Same request/response shape as chat's group avatar.
 */
export interface ProfileAvatarUploadUrlRequest {
  readonly contentType: 'image/webp' | 'image/jpeg' | 'image/png';
  readonly sizeBytes: number;
}

/**
 * D-167. `POST /api/v1/me/cover/upload-url` → the same presigned POST, for a key
 * under the same `avatars/users/<me>/` prefix; then `PATCH /api/v1/me { coverKey }`.
 */
export type ProfileCoverUploadUrlRequest = ProfileAvatarUploadUrlRequest;
