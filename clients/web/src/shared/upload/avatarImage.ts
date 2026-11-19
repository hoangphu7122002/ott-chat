import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar';
import type { AvatarUploadUrlRequest, AvatarUploadUrlResponse } from '@chat/contract/api/avatar';
import type { ApiError, ApiResult } from '@web/api';
import { AVATAR_CROP, CROP_BACKGROUND, drawTransform, outputSize, workingSize } from './cropModel';
import type { CropSpec, CropView, DrawTransform, Size } from './cropModel';
import { paintPhoto } from './cropPaint';
import type { UploadResult } from './uploadToPresignedPost';

/**
 * A profile image, from the file a person picked to the key the server stores
 * (D-122 avatars, D-167 covers). The browser crops it and resizes it before
 * anything leaves the machine — D-52's precedent, the same reason a video's
 * poster frame is drawn here: there is no resize Lambda, so this *is* the
 * resize. What is cropped is decided by the editor (`ImageCropPicker`) as a
 * {@link CropView}; the arithmetic is `cropModel.ts`, the painting `cropPaint.ts`.
 *
 * Three layers, so each is testable without a browser:
 *
 *  - rules: {@link checkAvatarInput}, {@link checkAvatarBytes}, {@link uploadFailure};
 *  - {@link renderCrop}: decode → draw → encode, over an injectable
 *    {@link AvatarImageDeps} whose default is the real DOM;
 *  - {@link submitImage}: upload-url → presigned POST → set-by-key, over
 *    injected service calls, so profile, group and cover share one flow.
 *
 * The names say `avatar` for history; the same rules, failures and flow serve a cover.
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

/**
 * The longest side the photo is held at while it is being cropped (previews and
 * the stage redraw on every pointer move). A 48 MP picture is painted from a
 * copy this size, so dragging stays smooth.
 */
export const PREVIEW_MAX_EDGE_PX = 1600;

/**
 * The longest side the photo is decoded at when the file is finally cut. Sharp
 * enough for a 4x zoom into a 1500 px cover, small enough that a 48 MP file does
 * not need its full bitmap in memory.
 */
export const OUTPUT_SOURCE_MAX_EDGE_PX = 4096;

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
 * The encoded image against the server's cap. The presign's
 * `content-length-range` would refuse it anyway, but as a bare 400 from S3
 * after the upload; checking here says *why*, before a byte is sent.
 */
export function checkAvatarBytes(sizeBytes: number, maxBytes: number = AVATAR_MAX_BYTES): AvatarCheck {
  return sizeBytes > 0 && sizeBytes <= maxBytes ? OK : { ok: false, failure: 'tooLarge' };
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

/**
 * `toBlob` qualities, tried in order until the file fits the cap. 0.85 is what a
 * face at 512 px (30–90 KB) or a cover at 1500 x 500 (100–300 KB) needs; the
 * lower rungs exist for a noisy photo as JPEG, which can overshoot 512 KB.
 */
export const ENCODE_QUALITIES = [0.85, 0.75, 0.65, 0.5] as const;
/** The first rung: what a photo is encoded at when it fits. */
export const ENCODE_QUALITY = ENCODE_QUALITIES[0];

export interface DecodedImage {
  readonly width: number;
  readonly height: number;
  /** A real `ImageBitmap` in the browser; whatever the fake canvas accepts in a test. */
  readonly source: unknown;
  close(): void;
}

export interface CropCanvas {
  width: number;
  height: number;
  /** Fills `background`, then draws `source` (`image` pixels) by `transform`. `false`: no 2D context. */
  draw(source: unknown, image: Size, transform: DrawTransform, background: string): boolean;
  toBlob(type: string, quality: number): Promise<Blob | null>;
}

/** What {@link renderCrop} needs from the browser. The default is the DOM; a test fakes both. */
export interface AvatarImageDeps {
  /**
   * Decodes `file`. With `maxEdge`, a picture whose long side is longer is
   * reduced to it before it is handed back, and the original bitmap is released.
   */
  decode(file: Blob, maxEdge?: number): Promise<DecodedImage>;
  createCanvas(): CropCanvas;
}

export const domImageDeps: AvatarImageDeps = {
  // `createImageBitmap` applies EXIF orientation by default, so a portrait
  // phone photo is not drawn on its side.
  decode: async (file, maxEdge) => {
    const bitmap = await createImageBitmap(file);
    const target = maxEdge === undefined ? bitmap : workingSize(bitmap, maxEdge);
    if (target.width === bitmap.width && target.height === bitmap.height) {
      return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
    }
    try {
      // A browser that ignores the resize options hands back the full size: its own answer is what counts.
      const scaled = await createImageBitmap(bitmap, {
        resizeWidth: target.width,
        resizeHeight: target.height,
        resizeQuality: 'high',
      });
      return { width: scaled.width, height: scaled.height, source: scaled, close: () => scaled.close() };
    } finally {
      bitmap.close();
    }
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
      draw: (source, image, transform, background) => {
        const context = canvas.getContext('2d');
        if (context === null) return false;
        context.fillStyle = background;
        context.fillRect(0, 0, canvas.width, canvas.height);
        paintPhoto(context, source as CanvasImageSource, image, transform);
        return true;
      },
      toBlob: (type, quality) => new Promise((resolve) => canvas.toBlob(resolve, type, quality)),
    };
  },
};

export type RenderedImage =
  | { readonly ok: true; readonly blob: Blob; readonly contentType: EncodedType }
  | { readonly ok: false; readonly failure: AvatarFailure };

/**
 * Cuts the picked file by `view` and encodes it. The file is decoded again here,
 * at up to {@link OUTPUT_SOURCE_MAX_EDGE_PX}, rather than reusing the editor's
 * reduced copy, so a deep zoom is as sharp as the photo allows; the view means
 * the same thing at any resolution (`cropModel.ts`). The output is as wide as
 * `spec` and the source pixels allow, with Fit's empty bands filled white.
 *
 * A browser that cannot encode a type does not fail — `toBlob` silently hands
 * back a PNG — so the answer's own `type` is what says whether WebP worked, and
 * JPEG is the fallback. Within a type, quality steps down until the file fits.
 */
export async function renderCrop(
  file: Blob,
  view: CropView,
  spec: CropSpec = AVATAR_CROP,
  deps: AvatarImageDeps = domImageDeps,
): Promise<RenderedImage> {
  let image: DecodedImage;
  try {
    image = await deps.decode(file, OUTPUT_SOURCE_MAX_EDGE_PX);
  } catch {
    return { ok: false, failure: 'unreadable' };
  }

  try {
    if (image.width <= 0 || image.height <= 0) return { ok: false, failure: 'unreadable' };
    const size = outputSize(spec, image, view);
    const canvas = deps.createCanvas();
    canvas.width = size.width;
    canvas.height = size.height;
    const transform = drawTransform(image, view, spec.aspect, { x: 0, y: 0, ...size });
    if (!canvas.draw(image.source, image, transform, CROP_BACKGROUND))
      return { ok: false, failure: 'unreadable' };

    let tooLarge = false;
    for (const type of ENCODE_TYPES) {
      for (const quality of ENCODE_QUALITIES) {
        const blob = await canvas.toBlob(type, quality);
        // `null`, or a PNG: this browser cannot encode `type`; no quality will change that.
        if (blob === null || blob.type !== type) break;
        if (checkAvatarBytes(blob.size, spec.maxBytes).ok) return { ok: true, blob, contentType: type };
        tooLarge = true;
      }
    }
    return { ok: false, failure: tooLarge ? 'tooLarge' : 'unreadable' };
  } finally {
    image.close();
  }
}

/** The avatar (and group avatar) crop: a square, at most {@link AVATAR_CROP}'s width. */
export const renderAvatar = (
  file: Blob,
  view: CropView,
  deps: AvatarImageDeps = domImageDeps,
): Promise<RenderedImage> => renderCrop(file, view, AVATAR_CROP, deps);

// --- upload → set ---------------------------------------------------------------

/** The two calls an avatar, a group photo or a cover supplies; everything between them is the same. */
export interface ImageUploadTarget {
  requestUploadUrl(request: AvatarUploadUrlRequest): Promise<ApiResult<AvatarUploadUrlResponse>>;
  /** `PATCH` the key the upload produced onto whatever holds the image. */
  setKey(key: string): Promise<ApiResult<void>>;
}

/** What a profile or a group supplies for an avatar. */
export interface AvatarTarget {
  requestUploadUrl(request: AvatarUploadUrlRequest): Promise<ApiResult<AvatarUploadUrlResponse>>;
  setAvatar(avatarKey: string): Promise<ApiResult<void>>;
}

/** What a profile supplies for its cover (D-167). */
export interface CoverTarget {
  requestUploadUrl(request: AvatarUploadUrlRequest): Promise<ApiResult<AvatarUploadUrlResponse>>;
  setCover(coverKey: string): Promise<ApiResult<void>>;
}

export const avatarUploadTarget = (target: AvatarTarget): ImageUploadTarget => ({
  requestUploadUrl: (request) => target.requestUploadUrl(request),
  setKey: (key) => target.setAvatar(key),
});

export const coverUploadTarget = (target: CoverTarget): ImageUploadTarget => ({
  requestUploadUrl: (request) => target.requestUploadUrl(request),
  setKey: (key) => target.setCover(key),
});

export type SubmitResult =
  { readonly ok: true } | { readonly ok: false; readonly failure: AvatarFailure; readonly reason?: string };

type Upload = (url: string, fields: Readonly<Record<string, string>>, blob: Blob) => Promise<UploadResult>;

/**
 * Upload-url → presigned POST → `PATCH { …Key }`. Every step asks for a fresh
 * URL, so retrying after `expired` is calling this again.
 *
 * An API refusal keeps the server's words as `reason` — quoted, not
 * translated, the same rule as `FailureText` — and a transport failure is
 * `network`.
 */
export async function submitImage(
  rendered: { readonly blob: Blob; readonly contentType: EncodedType },
  target: ImageUploadTarget,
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

  const set = await target.setKey(presigned.value.key);
  if (!set.ok) return fromApi(set.error);
  return { ok: true };
}

/** {@link submitImage} for an avatar. */
export const submitAvatar = (
  rendered: { readonly blob: Blob; readonly contentType: EncodedType },
  target: AvatarTarget,
  upload: Upload,
): Promise<SubmitResult> => submitImage(rendered, avatarUploadTarget(target), upload);

/** {@link submitImage} for a cover. */
export const submitCover = (
  rendered: { readonly blob: Blob; readonly contentType: EncodedType },
  target: CoverTarget,
  upload: Upload,
): Promise<SubmitResult> => submitImage(rendered, coverUploadTarget(target), upload);
