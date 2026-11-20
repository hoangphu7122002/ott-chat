import type { ApiResult } from '@web/api';
import type {
  BlockedUserDto,
  FriendQrDto,
  FriendRequestDirection,
  FriendRequestDto,
  PersonSuggestionDto,
  UserProfileDto,
} from '@web/modules/people/types';

/**
 * Other people: their profile, friendship and blocking (D-120, release #11 T0b).
 *
 * Its own module, not `contacts` or `profile`: `profile` is the caller's own
 * `/me`, `contacts` is the friend list screen, and this is everything about
 * *another* person — the profile sheet, the friend-request inbox, the block
 * list (C3). Built from `@identity/contract/api/people` only.
 */
export interface PeopleService {
  /** `GET /users/:id` — anyone signed in may see this; never the email (FR-1.5). */
  getUser(userId: string): Promise<ApiResult<UserProfileDto>>;

  /** `GET /friend-requests?direction=incoming|outgoing` — pending only. */
  listFriendRequests(direction: FriendRequestDirection): Promise<ApiResult<readonly FriendRequestDto[]>>;

  /**
   * `POST /friend-requests { userId }` — idempotent per pair. If they already
   * asked you, their request comes back **accepted**.
   */
  sendFriendRequest(userId: string): Promise<ApiResult<FriendRequestDto>>;

  /** `POST /friend-requests/:id/accept` — recipient only. */
  acceptFriendRequest(requestId: string): Promise<ApiResult<FriendRequestDto>>;

  /** `POST /friend-requests/:id/decline` — recipient only. */
  declineFriendRequest(requestId: string): Promise<ApiResult<FriendRequestDto>>;

  /** `POST /friend-requests/:id/cancel` — sender only. */
  cancelFriendRequest(requestId: string): Promise<ApiResult<FriendRequestDto>>;

  /** `DELETE /friends/:userId`. */
  unfriend(userId: string): Promise<ApiResult<void>>;

  /** `GET /blocks` — the people the caller has blocked. */
  listBlocks(): Promise<ApiResult<readonly BlockedUserDto[]>>;

  /**
   * `PUT /blocks/:userId` — ends any friendship and pending request between the
   * two, for good. While it stands, either side is refused with 403
   * `detail.reason: BLOCKED_REASON`.
   */
  block(userId: string): Promise<ApiResult<void>>;

  /** `DELETE /blocks/:userId` — does not restore a friendship. */
  unblock(userId: string): Promise<ApiResult<void>>;

  /**
   * `GET /people/suggestions?limit=` — people you may know (D-160, FR-1.15):
   * friends of your friends, most mutual friends first. Never a friend, a pending
   * request, a block or yourself.
   */
  listSuggestions(limit?: number): Promise<ApiResult<readonly PersonSuggestionDto[]>>;

  /** `GET /me/qr` — my current friend-QR token, created on first use (D-175, FR-1.17). */
  getMyQr(): Promise<ApiResult<FriendQrDto>>;

  /**
   * `POST /me/qr/rotate` — a new token; the old one stops resolving at once.
   * 429 when asked too often.
   */
  rotateMyQr(): Promise<ApiResult<FriendQrDto>>;

  /**
   * `GET /users/by-qr/:token` — whose QR this is, as `getUser` shows them. **One
   * 404 for every miss** (malformed, unknown, rotated, owner deleted). Adding the
   * person afterwards is the ordinary `sendFriendRequest`.
   */
  getUserByQr(token: string): Promise<ApiResult<UserProfileDto>>;
}
