import { MEDIA_LIMITS, mediaKindForContentType } from '@chat/contract/api/media';
import type { MediaKind } from '@chat/contract/api/media';

/**
 * Why an attach picks the file apart before a byte moves (ticket #45 §1): the
 * server (#43) and the presign (#44) both enforce `MEDIA_LIMITS` too, but a
 * user on campus wifi should not spend four minutes discovering their 25 MB
 * video is 30 MB. This is the **third** enforcement point reading the same
 * constants — never a client-invented MIME list or size, or three lists is
 * exactly the bug the T0b seam exists to prevent.
 */
export type AttachmentValidationError =
  | { readonly reason: 'unsupported-type' }
  | { readonly reason: 'too-large'; readonly kind: MediaKind; readonly maxSizeBytes: number };

export type AttachmentValidationResult =
  | { readonly ok: true; readonly kind: MediaKind }
  | { readonly ok: false; readonly error: AttachmentValidationError };

/**
 * Pure — takes only what a `File` structurally has that this decision needs,
 * so a test can pass a plain object instead of constructing a real `File`
 * (jsdom is not installed in this client — see `testing-frontend`).
 */
export interface AttachmentLike {
  readonly type: string;
  readonly size: number;
}

/**
 * Every content type any kind accepts, derived once from `MEDIA_LIMITS` —
 * `Composer`'s file-picker `accept` attribute reads this rather than
 * inventing its own MIME list, the same reason `validateAttachment` reads
 * `MEDIA_LIMITS` instead of a client-side copy of the numbers.
 */
export const ACCEPTED_CONTENT_TYPES: readonly string[] = Object.values(MEDIA_LIMITS).flatMap(
  (limit) => limit.allowedContentTypes,
);

export function validateAttachment(file: AttachmentLike): AttachmentValidationResult {
  const kind = mediaKindForContentType(file.type);
  if (kind === undefined) return { ok: false, error: { reason: 'unsupported-type' } };

  const { maxSizeBytes } = MEDIA_LIMITS[kind];
  if (file.size > maxSizeBytes) return { ok: false, error: { reason: 'too-large', kind, maxSizeBytes } };

  return { ok: true, kind };
}
