/**
 * Re-exported, never redeclared (AGENTS rule 14, ADR-007 §4): a hand-written copy of
 * the response shape is a second definition of the contract, free to drift silently
 * until the mock meets the real service.
 */
export type {
  BlockedUserDto,
  FriendRequestDirection,
  FriendRequestDto,
  FriendshipState,
  SendFriendRequest,
  UserProfileDto,
} from '@identity/contract/api/people';
export { BLOCKED_REASON } from '@identity/contract/api/people';
