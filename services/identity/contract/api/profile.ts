/** What crosses the wire — never the domain shape itself (rule: hand-written client types). */
export interface ProfileDto {
  readonly id: string;
  readonly email: string;
  readonly displayName: string;
  readonly avatarUrl: string | null;
  /**
   * D-167. The profile cover (a 3:1 banner), or `null`: the client draws its flat
   * colour. Additive: a client that does not know the field ignores it.
   */
  readonly coverUrl: string | null;
  /** D-173, FR-3.9. Show my read receipts (and see others'). Default true. Only ever returned to the owner. */
  readonly showReadReceipts: boolean;
  /** D-173, FR-3.9. Show my last seen / online (and see others'). Default true. Only ever returned to the owner. */
  readonly showLastSeen: boolean;
}

/**
 * D-167. A cover is capped at the same bytes as an avatar (chat's
 * `AVATAR_MAX_BYTES`, 512 KB; a unit test keeps the two equal): the browser
 * resizes it to {@link COVER_WIDTH_PX} x {@link COVER_HEIGHT_PX} (3:1) and encodes it
 * as WebP or JPEG before it leaves the machine, so there is one object per
 * cover and no resize Lambda.
 */
export const COVER_MAX_BYTES = 512 * 1024;
export const COVER_WIDTH_PX = 1500;
export const COVER_HEIGHT_PX = 500;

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
  /** D-167. **Only `null`, to remove the cover**; absent: unchanged. Same reason as `avatarUrl`. */
  readonly coverUrl?: null;
  /**
   * D-167. The `key` from `POST /me/cover/upload-url`, once the upload has
   * finished. Checked like `avatarKey` (the caller's prefix, the object exists,
   * still an image under the cap), then stored as its public URL. Never together
   * with `coverUrl`; may travel with `avatarKey` and `displayName`.
   */
  readonly coverKey?: string;
  /** D-173. Absent: unchanged. */
  readonly showReadReceipts?: boolean;
  /** D-173. Absent: unchanged. */
  readonly showLastSeen?: boolean;
}
