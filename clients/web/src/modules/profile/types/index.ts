/**
 * Re-exported, never redeclared (AGENTS rule 14, ADR-007 §4): a hand-written copy of
 * the response shape is a second definition of the contract, free to drift silently
 * until the mock meets the real service.
 */
export type { ProfileDto, UpdateProfileRequest } from '@identity/contract/api/profile';
export type {
  ProfileAvatarUploadUrlRequest,
  ProfileCoverUploadUrlRequest,
} from '@identity/contract/api/people';
// Identity answers with chat's shape, by contract ("same request/response shape
// as chat's group avatar", `@identity/contract/api/people`), and its handler
// imports this very type — so the client does too, rather than a copy.
export type { AvatarUploadUrlResponse } from '@chat/contract/api/avatar';
export type { AccountDeletionDto, DeleteMyAccountRequest } from '@identity/contract/api/account-deletion';
