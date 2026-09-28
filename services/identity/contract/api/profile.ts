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
  /**
   * D-122. The `key` from `POST /me/avatar/upload-url`, once the upload has
   * finished. The server checks it is the caller's and that the object exists,
   * then stores its public URL as `avatarUrl`. Never together with `avatarUrl`.
   */
  readonly avatarKey?: string;
}
