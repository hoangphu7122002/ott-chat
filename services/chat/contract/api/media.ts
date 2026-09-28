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
 * /api/v1/conversations/:id/media/view-url?key=<key>` — what `routes.ts`
 * actually declares. `key` is a query parameter, not a path segment: it
 * contains slashes (`mediaKeyPrefix`), and a path segment cannot (#55). The
 * handoff's §1 summary names two different paths; the handoff is wrong.
 */

/**
 * The three kinds of attachment this system stores — same three names as
 * `MessageKindDto` in `message.ts` minus `text`, kept as a local literal
 * rather than imported so this file has no dependency on a frozen one.
 */
export type MediaKind = 'image' | 'video' | 'document';

/**
 * Size and content-type limits, named once. #43 enforces these server-side,
 * #44 puts them into the presign's `content-length-range` and its
 * `Content-Type` condition, #45 rejects before an upload ever starts — three
 * enforcement points reading one source, so "25 MB" (or an allowed content
 * type) is never typed twice somewhere able to disagree with itself.
 *
 * **Why the content-type lists are this short, and will stay short:** this
 * system does no transcoding and no server-side media processing of any
 * kind, and never will (D-51 rules it out for video explicitly; D-52 is why
 * the video poster frame is drawn client-side with `<canvas>` instead).
 * Nothing between S3 and the browser can turn a file this system cannot
 * natively display into one it can. So each list holds exactly what a
 * browser renders on its own — `<img>` for the image types, the built-in
 * `<video>` element for `.mp4`/H.264, the built-in PDF viewer for documents —
 * plus, for video, what a `<canvas>` can draw a frame from to make that
 * poster. A file this system can store and then cannot show is worse than
 * one it never accepted; the next person who wants `image/heic` or
 * `application/msword` should have to argue that in a PR, not find a gap
 * in this list.
 */
/** One kind's shape inside `MEDIA_LIMITS` — named so the map below can be
 * typed explicitly instead of leaning on `as` to narrow it back down. */
interface MediaLimit {
  readonly maxSizeBytes: number;
  readonly allowedContentTypes: readonly string[];
}

export const MEDIA_LIMITS: Readonly<Record<MediaKind, MediaLimit>> = {
  /** FR-5.2. PNG/JPEG/WebP/GIF: every current browser renders all four inline. */
  image: {
    maxSizeBytes: 10 * 1024 * 1024,
    allowedContentTypes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
  },
  /**
   * FR-5.3, D-51: exactly one container/codec, because no transcoding exists
   * or is wanted — a list here would be a promise this system cannot keep
   * for anything but `.mp4` H.264.
   */
  video: { maxSizeBytes: 25 * 1024 * 1024, allowedContentTypes: ['video/mp4'] },
  /**
   * FR-5.4. PDF only: the one document type every major browser renders
   * with its own built-in viewer, and it still downloads under its original
   * filename when it does not.
   */
  document: { maxSizeBytes: 25 * 1024 * 1024, allowedContentTypes: ['application/pdf'] },
};

/** Every `MediaKind`, listed once so `mediaKindForContentType` has something
 * to search without reaching for `Object.keys` (which forgets the literal
 * keys of an object typed by an interface, and would need an `as` to get
 * them back). */
const MEDIA_KINDS: readonly MediaKind[] = ['image', 'video', 'document'];

/**
 * The inverse of `MEDIA_LIMITS`: given a content type, which kind is it? So
 * a caller — #43's domain rule, #44's presign, #45's file picker — looks the
 * answer up instead of re-deriving its own copy of the same three lists.
 * `undefined` means "not an accepted content type at all", which every
 * caller must reject the same way regardless of which kind it almost was.
 */
export const mediaKindForContentType = (contentType: string): MediaKind | undefined =>
  MEDIA_KINDS.find((kind) => MEDIA_LIMITS[kind].allowedContentTypes.includes(contentType));

/**
 * How long a signed URL this contract hands out stays valid. Named once so
 * the adapter that signs a URL and the handler that reports its expiry read
 * the same number instead of agreeing by coincidence.
 */
export const MEDIA_URL_TTL_SECONDS = {
  /**
   * NFR-8: 5 minutes. An upload starts as soon as the browser has the
   * presigned POST; there is no reason for that window to outlive the
   * request that asked for it.
   */
  upload: 5 * 60,
  /**
   * NFR-8, D-50: the decision names a range, "1–2 hours" — this contract
   * picks the top of it. The acceptance test in `docs/plan/release-6-media.md`
   * §T5 seeks a 20-minute video at minute 18; a real conversation can sit
   * open far longer than that while someone scrolls back to an old clip, and
   * the whole reason D-50 signs through CloudFront instead of returning a
   * 5-minute URL is to survive a viewing session, not just a proof clip. Two
   * hours costs nothing extra — CloudFront egress is flat to 1 TB — so there
   * is no reason to pick the shorter end of the range.
   */
  view: 2 * 60 * 60,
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
 *
 * `contentType` is a `string`, not `MediaKind`, on purpose: the wire value is
 * a MIME type (`image/png`), not one of the three kind names, and the two
 * must not be conflated. The server looks it up with
 * `mediaKindForContentType` and rejects anything that misses every list in
 * `MEDIA_LIMITS`.
 */
export interface MediaUploadUrlRequest {
  readonly contentType: string;
  readonly sizeBytes: number;
  /**
   * The name the file will be sent under, so a **document** downloads under
   * it (FR-5.4, QA-7) instead of the S3 key: the server has no other chance
   * to learn this before the object exists, so it is carried here and set as
   * `Content-Disposition` object metadata at upload time — CloudFront+S3
   * never add that header on their own. Optional because an image or video
   * has no use for it (both render inline); when present for one of those
   * kinds anyway, the server simply ignores it.
   */
  readonly filename?: string;
}

/**
 * A presigned POST — the wire form of what `MediaUrlSigner.uploadUrl`
 * returns in `ports.ts`. Shaped so the browser can build a `FormData` from
 * `fields` and send it to `url` without deciding anything itself. `key` is
 * what the browser later hands back as `MediaDto.key` (`message.ts`) once
 * the upload finishes — never a URL, because nothing has been stored yet.
 * The POST itself is valid for `MEDIA_URL_TTL_SECONDS.upload`: the adapter
 * signs with that number and never a literal of its own.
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
 * it stops working. `expiresAt` is carried explicitly so a client can decide
 * to re-ask before a viewing URL dies mid-render, rather than discovering
 * expiry as a 403 partway through a video. The port itself returns only the
 * URL; the handler computes `expiresAt` as `now + MEDIA_URL_TTL_SECONDS.view`
 * — the same number the adapter behind the port signs with — so the two
 * agree by construction rather than by whoever wrote the handler copying the
 * right constant.
 */
export interface MediaViewUrlResponse {
  readonly url: string;
  readonly expiresAt: string;
}
