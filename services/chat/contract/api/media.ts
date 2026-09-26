/**
 * The wire shape of the two media routes (release #6, ticket T0b — FR-5.2 …
 * FR-5.4, D-50, D-51, D-53, NFR-8). **Defined once and imported**, same as
 * `message.ts` beside it: the web client builds a `FormData` from this shape
 * and `MediaUrlSigner` in `ports.ts` returns it, so a change here fails to
 * compile on every side at once rather than drifting until someone notices
 * in a browser.
 *
 * Bytes never pass through this service. A browser asks here for permission,
 * then talks to storage directly — see `docs/plan/release-6-media.md` §1 for
 * why: a 25 MB video through a Lambda is minutes of billed time and a
 * timeout waiting to happen, to move bytes the browser could have sent
 * itself.
 *
 * ⚠️ The routes these DTOs answer are `POST
 * /api/v1/conversations/:id/media/upload-url` and `GET
 * /api/v1/conversations/:id/media/:key/view-url` — what `routes.ts` actually
 * declares. The handoff's §1 summary names two different paths; the handoff
 * is wrong.
 */

/**
 * Size and content-type limits, named once. #43 enforces these server-side,
 * #44 puts them into the presign's `content-length-range`, #45 rejects
 * before an upload ever starts — three enforcement points reading one
 * source, so "25 MB" is never typed twice somewhere able to disagree with
 * itself.
 */
export const MEDIA_LIMITS = {
  /** FR-5.2. */
  image: { maxSizeBytes: 10 * 1024 * 1024 },
  /**
   * FR-5.3, D-51: no transcoding exists or is wanted, so exactly one
   * container/codec is accepted rather than a list this system cannot
   * actually play back.
   */
  video: { maxSizeBytes: 25 * 1024 * 1024, allowedContentType: 'video/mp4' },
  /** FR-5.4. */
  document: { maxSizeBytes: 25 * 1024 * 1024 },
} as const;

/**
 * The key prefix every upload lives under, decided once, here. D-53's
 * server-side prefix check assumes this shape, `MediaUrlSigner.verify`
 * enforces it, and the presign condition, the IAM policy on the media role
 * and the CloudFront behaviour all read it back — settling it in three
 * places instead of one is how they end up disagreeing.
 */
export const mediaKeyPrefix = (userId: string): string => `uploads/${userId}/`;

/**
 * `POST /api/v1/conversations/:id/media/upload-url` — what the browser is
 * about to send, and nothing else. Content type and size only: the server
 * decides the key, the expiry and the exact form fields, none of which a
 * client could supply before it has a signed answer to ask for.
 */
export interface MediaUploadUrlRequest {
  readonly contentType: string;
  readonly sizeBytes: number;
}

/**
 * A presigned POST — the wire form of what `MediaUrlSigner.uploadUrl`
 * returns in `ports.ts`. Shaped so the browser can build a `FormData` from
 * `fields` and send it to `url` without deciding anything itself. `key` is
 * what the browser later hands back as `MediaDto.key` (`message.ts`) once
 * the upload finishes — never a URL, because nothing has been stored yet.
 */
export interface MediaUploadUrlResponse {
  readonly url: string;
  readonly fields: Record<string, string>;
  readonly key: string;
}

/**
 * `GET /api/v1/conversations/:id/media/:key/view-url` — the key is the
 * whole request and travels as a path parameter, so there is no request DTO
 * for this route: a body would carry nothing a path segment does not
 * already say.
 */

/**
 * The wire form of what `MediaUrlSigner.viewUrl` returns, plus the instant
 * it stops working. `expiresAt` is carried explicitly (D-50: signed 1–2
 * hours) so a client can decide to re-ask before a viewing URL dies
 * mid-render, rather than discovering expiry as a 403 partway through a
 * video.
 */
export interface MediaViewUrlResponse {
  readonly url: string;
  readonly expiresAt: string;
}
