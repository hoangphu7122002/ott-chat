/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ProfileDto {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
}

/** `PATCH /me`. */
export interface UpdateProfileRequest {
  /** Absent: unchanged. */
  readonly displayName?: string;
  /** FR-1.3. An absolute http(s) URL; `null` clears it; absent: unchanged. */
  readonly avatarUrl?: string | null;
}
