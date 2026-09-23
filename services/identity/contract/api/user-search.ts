/**
 * `GET /users?q=`. FR-1.5: never carries another user's full email address —
 * only the caller's own match carries `email`.
 */
export interface UserSearchResultDto {
  readonly id: string;
  readonly displayName: string;
  readonly email?: string;
}
