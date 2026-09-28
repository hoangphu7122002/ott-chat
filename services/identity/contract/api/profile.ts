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
  /**
   * FR-1.3. **Only `null`, to clear the avatar**; absent: unchanged. Any string
   * is refused with 400 (QA-2): a free-text URL let anyone point their avatar at
   * a third-party host (a tracking pixel every viewer would fetch), which is
   * exactly what D-122 replaced. Setting an avatar is `avatarKey`'s job alone.
   */
  readonly avatarUrl?: null;
  /**
   * D-122. The `key` from `POST /me/avatar/upload-url`, once the upload has
   * finished. The server checks it is the caller's and that the object exists,
   * then stores its public URL as `avatarUrl`. The only way to set an avatar.
   * Never together with `avatarUrl`.
   */
  readonly avatarKey?: string;
}
