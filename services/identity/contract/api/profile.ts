/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ProfileDto {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

/** `PATCH /me`. */
export interface UpdateProfileRequest {
  readonly displayName: string;
}
