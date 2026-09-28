import { AVATAR_MAX_BYTES, AVATAR_MAX_EDGE_PX } from '@chat/contract/api/avatar';
import type { AvatarUploadUrlRequest, AvatarUploadUrlResponse } from '@chat/contract/api/avatar';
import type { ApiError, ApiResult } from '@web/api';
import type { UploadResult } from './uploadToPresignedPost';

/**
 * An avatar, from the file a person picked to the key the server stores
 * (D-122, release #11 C2). The browser crops it square and resizes it to
 * {@link AVATAR_MAX_EDGE_PX} before anything leaves the machine — D-52's
 * precedent, the same reason a video's poster frame is drawn here: there is
 * no resize Lambda, so this *is* the resize.
 *
 * Three layers, so each is testable without a browser (jsdom is not
 * installed in this client — see `testing-frontend`):
 *
 *  - pure arithmetic and rules: {@link squareCrop}, {@link targetEdge},
 *    {@link panByDrag}, {@link checkAvatarInput}, {@link checkAvatarBytes},
 *    {@link uploadFailure};
 *  - {@link renderAvatar}: decode → draw → encode, over an injectable
 *    {@link AvatarImageDeps} whose default is the real DOM;
 *  - {@link submitAvatar}: upload-url → presigned POST → set-by-key, over
 *    injected service calls, so profile and group share one flow.
 */

/**
 * What a person may pick. The formats every browser this app runs in can
 * decode into a `<canvas>`. HEIC is not among them (Chrome and Firefox cannot
 * decode it), so it is refused by name rather than failing as "unreadable".
 */
export const AVATAR_INPUT_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;

/**
 * The picked file, *before* resizing. Generous — a 12 MP phone photo is 3–8
 * MB — but bounded, because decoding a 200 MB file into a bitmap is how a tab
 * runs out of memory. The cap the server enforces is on the output.
 */
export const AVATAR_INPUT_MAX_BYTES = 20 * 1024 * 1024;

/** Why an avatar did not get set. Each one is one sentence under `avatar.error.*`. */
export type AvatarFailure =
  'wrongType' | 'inputTooLarge' | 'unreadable' | 'tooLarge' | 'expired' | 'network' | 'failed';

export type AvatarCheck = { readonly ok: true } | { readonly ok: false; readonly failure: AvatarFailure };

const OK: AvatarCheck = { ok: true };

/** The type allow-list and the input cap, checked before the file is even decoded. */
export function checkAvatarInput(file: { readonly type: string; readonly size: number }): AvatarCheck {
  if (!(AVATAR_INPUT_TYPES as readonly string[]).includes(file.type))
    return { ok: false, failure: 'wrongType' };
  if (file.size > AVATAR_INPUT_MAX_BYTES) return { ok: false, failure: 'inputTooLarge' };
  return OK;
}

/**
 * The encoded avatar against the server's cap. The presign's
 * `content-length-range` would refuse it anyway, but as a bare 400 from S3
 * after the upload; checking here says *why*, before a byte is sent.
 */
export function checkAvatarBytes(sizeBytes: number, maxBytes: number = AVATAR_MAX_BYTES): AvatarCheck {
  return sizeBytes > 0 && sizeBytes <= maxBytes ? OK : { ok: false, failure: 'tooLarge' };
}

/** Where the square sits inside the picture: each axis 0…1 of the free range, 0.5 is centred. */
export interface Pan {
  readonly x: number;
  readonly y: number;
}

export const CENTRED: Pan = { x: 0.5, y: 0.5 };

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/** A square in source pixels: `drawImage(source, sx, sy, size, size, …)`. */
export interface CropRect {
  readonly sx: number;
  readonly sy: number;
  readonly size: number;
}

/**
 * The largest square that fits, placed by `pan`. Only the long axis has any
 * room, so on a landscape photo `pan.y` does nothing, and vice versa.
 *
 * `pan` has the same meaning as a CSS `object-position` percentage on an
 * `object-fit: cover` square, which is what lets the preview be a plain
 * `<img>` that shows exactly what this will cut.
 */
export function squareCrop(width: number, height: number, pan: Pan = CENTRED): CropRect {
  const size = Math.min(width, height);
  return {
    sx: Math.round((width - size) * clamp01(pan.x)),
    sy: Math.round((height - size) * clamp01(pan.y)),
    size,
  };
}

/** The output edge: never larger than the crop (no upscaling a tiny image), never larger than the cap. */
export function targetEdge(cropSize: number, maxEdge: number = AVATAR_MAX_EDGE_PX): number {
  return Math.max(1, Math.min(Math.round(cropSize), maxEdge));
}

/**
 * Dragging the preview. The picture is drawn `cover` in a `viewSize` square,
 * so its long side overhangs by `scaled - viewSize` pixels; dragging right by
 * `dx` shows more of the left, which is a smaller `pan.x`.
 */
export function panByDrag(
  pan: Pan,
  dx: number,
  dy: number,
  image: { readonly width: number; readonly height: number },
  viewSize: number,
): Pan {
  const short = Math.min(image.width, image.height);
  if (short <= 0 || viewSize <= 0) return pan;
  const scale = viewSize / short;
  const freeX = image.width * scale - viewSize;
  const freeY = image.height * scale - viewSize;
  return {
    x: freeX > 0 ? clamp01(pan.x - dx / freeX) : pan.x,
    y: freeY > 0 ? clamp01(pan.y - dy / freeY) : pan.y,
  };
}

/**
 * A presigned POST that did not land. `403` is S3's answer to a policy that
 * expired (NFR-8: five minutes) or does not match — asking for a new URL is
 * the fix. `0` is `uploadToPresignedPost`'s "no answer at all".
 */
export function uploadFailure(status: number): AvatarFailure {
  if (status === 403) return 'expired';
  if (status === 0) return 'network';
  return 'failed';
}

// --- decode → draw → encode ---------------------------------------------------

/** The types the encoder is asked for, in order. Safari before 17 cannot encode WebP. */
export const ENCODE_TYPES = ['image/webp', 'image/jpeg'] as const;
export type EncodedType = (typeof ENCODE_TYPES)[number];

/** `toBlob` quality for both lossy formats. A 512 px face at 0.85 is 30–90 KB, far under the cap. */
export const ENCODE_QUALITY = 0.85;

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  /** A real `ImageBitmap` in the browser; whatever the fake canvas accepts in a test. */
  readonly source: unknown;
  close(): void;
}

export interface AvatarCanvas {
  width: number;
  height: number;
  /** `(source, sx, sy, sw, sh, 0, 0, edge, edge)`, the nine-argument form. */
  draw(source: unknown, crop: CropRect, edge: number): boolean;
  toBlob(type: string, quality: number): Promise<Blob | null>;
}

/** What {@link renderAvatar} needs from the browser. The default is the DOM; a test fakes both. */
export interface AvatarImageDeps {
  decode(file: Blob): Promise<DecodedImage>;
  createCanvas(): AvatarCanvas;
}

export const domImageDeps: AvatarImageDeps = {
  // `createImageBitmap` applies EXIF orientation by default, so a portrait
  // phone photo is not drawn on its side.
  decode: async (file) => {
    const bitmap = await createImageBitmap(file);
    return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
  },
  createCanvas: () => {
    const canvas = document.createElement('canvas');
    return {
      get width() {
        return canvas.width;
      },
      set width(value: number) {
        canvas.width = value;
      },
      get height() {
        return canvas.height;
      },
      set height(value: number) {
        canvas.height = value;
      },
      draw: (source, crop, edge) => {
        const context = canvas.getContext('2d');
        if (context === null) return false;
        context.imageSmoothingQuality = 'high';
        context.drawImage(
          source as CanvasImageSource,
          crop.sx,
          crop.sy,
          crop.size,
          crop.size,
          0,
          0,
          edge,
          edge,
        );
        return true;
      },
      toBlob: (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)),
    };
  },
};

export type RenderedAvatar =
  | { readonly ok: true; readonly blob: Blob; readonly contentType: EncodedType }
  | { readonly ok: false; readonly failure: AvatarFailure };

/**
 * Crops, resizes and encodes. A browser that cannot encode a type does not
 * fail — `toBlob` silently hands back a PNG — so the answer's own `type` is
 * what says whether WebP worked, and JPEG is the fallback.
 */
export async function renderAvatar(
  file: Blob,
  pan: Pan = CENTRED,
  deps: AvatarImageDeps = domImageDeps,
): Promise<RenderedAvatar> {
  let image: DecodedImage;
  try {
    image = await deps.decode(file);
  } catch {
    return { ok: false, failure: 'unreadable' };
  }

  try {
    if (image.width <= 0 || image.height <= 0) return { ok: false, failure: 'unreadable' };
    const crop = squareCrop(image.width, image.height, pan);
    const edge = targetEdge(crop.size);
    const canvas = deps.createCanvas();
    canvas.width = edge;
    canvas.height = edge;
    if (!canvas.draw(image.source, crop, edge)) return { ok: false, failure: 'unreadable' };

    for (const type of ENCODE_TYPES) {
      const blob = await canvas.toBlob(type, ENCODE_QUALITY);
      if (blob === null || blob.type !== type) continue;
      const bytes = checkAvatarBytes(blob.size);
      if (!bytes.ok) return bytes;
      return { ok: true, blob, contentType: type };
    }
    return { ok: false, failure: 'unreadable' };
  } finally {
    image.close();
  }
}

// --- upload → set ---------------------------------------------------------------

/** The two calls a profile or a group supplies; everything between them is the same. */
export interface AvatarTarget {
  requestUploadUrl(request: AvatarUploadUrlRequest): Promise<ApiResult<AvatarUploadUrlResponse>>;
  setAvatar(avatarKey: string): Promise<ApiResult<void>>;
}

export type SubmitResult =
  { readonly ok: true } | { readonly ok: false; readonly failure: AvatarFailure; readonly reason?: string };

type Upload = (url: string, fields: Readonly<Record<string, string>>, blob: Blob) => Promise<UploadResult>;

/**
 * Upload-url → presigned POST → `PATCH { avatarKey }`. Every step asks for a
 * fresh URL, so retrying after `expired` is calling this again.
 *
 * An API refusal keeps the server's words as `reason` — quoted, not
 * translated, the same rule as `FailureText` — and a transport failure is
 * `network`.
 */
export async function submitAvatar(
  rendered: { readonly blob: Blob; readonly contentType: EncodedType },
  target: AvatarTarget,
  upload: Upload,
): Promise<SubmitResult> {
  const fromApi = (error: ApiError): SubmitResult => {
    if (error.clientText === 'network') return { ok: false, failure: 'network' };
    if (error.clientText === 'unknown') return { ok: false, failure: 'failed' };
    return { ok: false, failure: 'failed', reason: error.message };
  };

  const presigned = await target.requestUploadUrl({
    contentType: rendered.contentType,
    sizeBytes: rendered.blob.size,
  });
  if (!presigned.ok) return fromApi(presigned.error);

  const sent = await upload(presigned.value.url, presigned.value.fields, rendered.blob);
  if (!sent.ok) return { ok: false, failure: uploadFailure(sent.status) };

  const set = await target.setAvatar(presigned.value.key);
  if (!set.ok) return fromApi(set.error);
  return { ok: true };
}
