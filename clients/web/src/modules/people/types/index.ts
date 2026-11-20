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
  PersonSuggestionDto,
  SendFriendRequest,
  UserProfileDto,
} from '@identity/contract/api/people';
export { BLOCKED_REASON } from '@identity/contract/api/people';
// D-175 (FR-1.17): my friend QR token.
export type { FriendQrDto } from '@identity/contract/api/qr';
// D-159: chat's refusal of a direct conversation between non-friends. Kept with the other
// refusal reason the people screens read, so one place knows both.
export { NOT_FRIENDS_REASON } from '@chat/contract/api/conversation';
