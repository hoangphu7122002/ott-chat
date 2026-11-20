/**
 * The personal friend QR (FR-1.17, D-175).
 *
 * `GET /api/v1/me/qr` → `FriendQrDto`: my current token, created on first use.
 * `POST /api/v1/me/qr/rotate` → 200 `FriendQrDto`: a new token; the old one stops
 * resolving at once (rate-limited: 429 + `Retry-After`).
 * `GET /api/v1/users/by-qr/:token` → `UserProfileDto` (`./people.ts`) of the token's
 * owner, exactly what `GET /users/:id` shows. Every miss — a malformed, unknown or
 * rotated token, or an owner who deleted their account — is the same 404. Adding the
 * person is the ordinary `POST /api/v1/friend-requests`; a block answers 403
 * `BLOCKED` there, as for any request.
 *
 * The QR encodes `https://<web origin>/add/<token>`; building that link is the
 * client's, which knows its own origin (`QR_LINK_PATH` is the shared path).
 */
export interface FriendQrDto {
  readonly token: string;
}

/** The path segment before the token in the shared link: `https://<origin>/add/<token>`. */
export const FRIEND_QR_LINK_PATH = '/add/';
