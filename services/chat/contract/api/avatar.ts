/**
 * Group avatars upload the same way profile avatars do (D-122) — release #11, T0.
 *
 * `POST /api/v1/conversations/:id/avatar/upload-url` (Owner only, FR-2.6)
 * returns a presigned POST for `avatars/conversations/<id>/<uuid>.webp`.
 * Then `PATCH /api/v1/conversations/:id` `{ avatarKey }` sets it: the server
 * `HeadObject`s the key and checks its prefix (D-53's rule, applied here) and
 * stores the public URL. The client resizes before uploading (D-52's precedent),
 * so there is exactly one object per avatar and no resize Lambda.
 */
export interface AvatarUploadUrlRequest {
  readonly contentType: 'image/webp' | 'image/jpeg' | 'image/png';
  readonly sizeBytes: number;
}

export interface AvatarUploadUrlResponse {
  readonly url: string;
  readonly fields: Readonly<Record<string, string>>;
  readonly key: string;
}

/** Client resizes to at most this edge, and the server refuses anything larger than the byte cap. */
export const AVATAR_MAX_EDGE_PX = 512;
export const AVATAR_MAX_BYTES = 512 * 1024;
