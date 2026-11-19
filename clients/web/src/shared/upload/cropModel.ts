import { AVATAR_MAX_BYTES, AVATAR_MAX_EDGE_PX } from '@chat/contract/api/avatar';
import { COVER_HEIGHT_PX, COVER_MAX_BYTES, COVER_WIDTH_PX } from '@identity/contract/api/profile';

/**
 * The arithmetic of the crop editor (D-167), shared by the avatar and the
 * cover: where the photo sits inside a fixed crop frame, what zooming, panning
 * and rotating do to that, and what rectangle ends up in the uploaded file.
 * Pure — no React, no DOM, no canvas — so every rule here is a one-line test.
 *
 * ## The one picture to keep in mind
 *
 * The **frame** is the crop: `aspect` wide and `1` tall, in an abstract unit
 * (a circle and a soft square have aspect 1, the cover 3). The **photo** is
 * drawn centred on a point `(x, y)` away from the frame's centre, scaled by
 * `zoom` times the *fit* scale, and turned by `rotation`.
 *
 * - **zoom 1 is "Fit"**: the whole photo is visible inside the frame, so a wide
 *   screenshot in a circle shows its full width and leaves empty bands above
 *   and below. Higher zoom magnifies from there; **"Fill"** is just the zoom at
 *   which the photo first covers the whole frame, so it is always reachable.
 * - `x` and `y` are fractions of the frame's width and height, so a view means
 *   the same thing on a 96 px preview, a 320 px stage and a 1500 px output. That
 *   is what makes "what you see is what is uploaded" a property of one number
 *   set instead of a promise between three renderers.
 * - **The photo never leaves the frame**: on an axis where it is larger than the
 *   frame it cannot be dragged far enough to show a gap; on an axis where it is
 *   smaller (Fit) it is pinned to the centre.
 */

export type Rotation = 0 | 90 | 180 | 270;

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Size {
  readonly x: number;
  readonly y: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export interface CropView {
  /** 1 is Fit; at most {@link maxZoom}. Always relative to the fit scale of the *rotated* photo. */
  readonly zoom: number;
  readonly rotation: Rotation;
  /** The photo's centre, as a fraction of the frame's width from the frame's centre. */
  readonly x: number;
  /** The photo's centre, as a fraction of the frame's height from the frame's centre. */
  readonly y: number;
}

/** What a crop produces: the frame's shape and the widest the encoded file may be. */
export interface CropSpec {
  /** Frame width / height. */
  readonly aspect: number;
  /** The encoded file is never wider than this; it is narrower when the source has fewer pixels there. */
  readonly maxWidth: number;
  /** The server's cap on the encoded file. */
  readonly maxBytes: number;
}

/** The shape drawn over the photo. A circle and a soft square both crop a square. */
export type CropShape = 'circle' | 'square' | 'banner';

export const AVATAR_CROP: CropSpec = { aspect: 1, maxWidth: AVATAR_MAX_EDGE_PX, maxBytes: AVATAR_MAX_BYTES };
export const COVER_CROP: CropSpec = {
  aspect: COVER_WIDTH_PX / COVER_HEIGHT_PX,
  maxWidth: COVER_WIDTH_PX,
  maxBytes: COVER_MAX_BYTES,
};

export const cropSpecFor = (shape: CropShape): CropSpec => (shape === 'banner' ? COVER_CROP : AVATAR_CROP);

export const ZOOM_MIN = 1;
/** The slider's top, unless Fill needs more (a very wide panorama in a square). */
export const ZOOM_MAX = 4;
/** One press of `+` or `-`. */
export const ZOOM_KEY_STEP = 0.25;
/** One press of an arrow key moves the photo this fraction of the frame. */
export const PAN_KEY_STEP = 0.05;

/** Painted behind the photo wherever Fit leaves the frame empty, so the file has no transparent band. */
export const CROP_BACKGROUND = '#ffffff';

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

const ROTATIONS: readonly Rotation[] = [0, 90, 180, 270];

export const isRotation = (value: number): value is Rotation =>
  (ROTATIONS as readonly number[]).includes(value);

/** The photo as the frame sees it: a quarter turn swaps its sides. */
export function rotatedSize(image: Size, rotation: Rotation): Size {
  return rotation === 90 || rotation === 270
    ? { width: image.height, height: image.width }
    : { width: image.width, height: image.height };
}

/** Frame units per source pixel at which the whole (rotated) photo just fits inside the frame. */
export function fitScale(image: Size, rotation: Rotation, aspect: number): number {
  const turned = rotatedSize(image, rotation);
  return Math.min(aspect / turned.width, 1 / turned.height);
}

/** Frame units per source pixel for `view`. */
export function scaleOf(image: Size, view: CropView, aspect: number): number {
  return fitScale(image, view.rotation, aspect) * view.zoom;
}

/**
 * How many frame widths and heights the photo spans. Below 1 on an axis the
 * photo is smaller than the frame there (Fit); at 1 or more it covers it.
 */
export function coverage(image: Size, view: CropView, aspect: number): Point {
  const turned = rotatedSize(image, view.rotation);
  const scale = scaleOf(image, view, aspect);
  return { x: (turned.width * scale) / aspect, y: turned.height * scale };
}

/** The zoom at which the photo first covers the whole frame ("Fill"). Never below 1. */
export function fillZoom(image: Size, rotation: Rotation, aspect: number): number {
  const turned = rotatedSize(image, rotation);
  const across = aspect / turned.width;
  const down = 1 / turned.height;
  return Math.max(across, down) / Math.min(across, down);
}

/** The slider's top: 4x, or more where Fill itself needs it. */
export function maxZoom(image: Size, rotation: Rotation, aspect: number): number {
  return Math.max(ZOOM_MAX, fillZoom(image, rotation, aspect));
}

/**
 * Pulls a view back to what is allowed: zoom inside its range, and the photo
 * inside the frame on every axis where it is bigger than the frame.
 */
export function clampView(view: CropView, image: Size, aspect: number): CropView {
  const zoom = clamp(view.zoom, ZOOM_MIN, maxZoom(image, view.rotation, aspect));
  const covered = coverage(image, { ...view, zoom }, aspect);
  const roomX = Math.max(0, (covered.x - 1) / 2);
  const roomY = Math.max(0, (covered.y - 1) / 2);
  return {
    zoom,
    rotation: view.rotation,
    x: clamp(view.x, -roomX, roomX),
    y: clamp(view.y, -roomY, roomY),
  };
}

/** "Fit": the whole photo visible, centred. */
export const fitView = (rotation: Rotation = 0): CropView => ({ zoom: ZOOM_MIN, rotation, x: 0, y: 0 });

/** "Fill": the photo covers the frame, centred. What a fresh pick starts as, and what "Reset" returns to. */
export function fillView(image: Size, aspect: number, rotation: Rotation = 0): CropView {
  return { zoom: fillZoom(image, rotation, aspect), rotation, x: 0, y: 0 };
}

/** A quarter turn clockwise. The turned photo starts filled: its old position means nothing on the new axes. */
export function rotateView(view: CropView, image: Size, aspect: number): CropView {
  const rotation = ROTATIONS[(ROTATIONS.indexOf(view.rotation) + 1) % ROTATIONS.length] ?? 0;
  return fillView(image, aspect, rotation);
}

/** Moves the photo by a fraction of the frame, and keeps it inside. */
export function panBy(view: CropView, dx: number, dy: number, image: Size, aspect: number): CropView {
  return clampView({ ...view, x: view.x + dx, y: view.y + dy }, image, aspect);
}

/**
 * Zooms to `zoom`, keeping the photo point under `anchor` (a position in frame
 * fractions from the frame's centre: the pointer, the pinch midpoint) where it
 * is. With no anchor, it zooms about the centre.
 */
export function zoomTo(
  view: CropView,
  zoom: number,
  image: Size,
  aspect: number,
  anchor: Point = { x: 0, y: 0 },
): CropView {
  const next = clamp(zoom, ZOOM_MIN, maxZoom(image, view.rotation, aspect));
  const ratio = next / view.zoom;
  return clampView(
    {
      zoom: next,
      rotation: view.rotation,
      x: anchor.x - (anchor.x - view.x) * ratio,
      y: anchor.y - (anchor.y - view.y) * ratio,
    },
    image,
    aspect,
  );
}

/** Zooms by a factor (a wheel notch, a pinch) about `anchor`. */
export const zoomBy = (
  view: CropView,
  factor: number,
  image: Size,
  aspect: number,
  anchor?: Point,
): CropView => zoomTo(view, view.zoom * factor, image, aspect, anchor);

/**
 * How much one wheel event zooms. A trackpad pinch arrives as a wheel event with
 * `ctrlKey` set and small deltas, so it gets a steeper curve than a plain wheel.
 * `deltaMode` 1 is lines and 2 is pages (Firefox on a mouse wheel); both are
 * turned into pixels first. The factor is bounded so one fast flick cannot jump
 * the whole range.
 */
export function wheelZoomFactor(event: {
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
}): number {
  const pixels = event.deltaY * (event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 400 : 1);
  return clamp(Math.exp(-pixels * (event.ctrlKey ? 0.01 : 0.0015)), 0.5, 2);
}

/** A two-finger pinch: how many times larger the gap between the fingers became. 1 when it cannot be told. */
export function pinchFactor(previousGap: number, gap: number): number {
  return previousGap > 0 && gap > 0 ? gap / previousGap : 1;
}

/** The keys the stage answers to, as one pure step. `null`: not a crop key, leave the event alone. */
export function viewAfterKey(view: CropView, key: string, image: Size, aspect: number): CropView | null {
  switch (key) {
    // The arrow moves the photo the way the finger would, so key and drag agree.
    case 'ArrowLeft':
      return panBy(view, -PAN_KEY_STEP, 0, image, aspect);
    case 'ArrowRight':
      return panBy(view, PAN_KEY_STEP, 0, image, aspect);
    case 'ArrowUp':
      return panBy(view, 0, -PAN_KEY_STEP, image, aspect);
    case 'ArrowDown':
      return panBy(view, 0, PAN_KEY_STEP, image, aspect);
    case '+':
    case '=':
      return zoomTo(view, view.zoom + ZOOM_KEY_STEP, image, aspect);
    case '-':
    case '_':
      return zoomTo(view, view.zoom - ZOOM_KEY_STEP, image, aspect);
    case 'Home':
      return fillView(image, aspect, view.rotation);
    default:
      return null;
  }
}

/** The zoom as the slider says it: `1`, `2.5`, never `2.5000001`. */
export const zoomText = (zoom: number): string => String(Math.round(zoom * 10) / 10);

// --- the stage -----------------------------------------------------------------

/** Margin around the frame, in CSS pixels: the dimmed ring in which the rest of the photo shows. */
export const STAGE_PAD = 20;

export interface StageLayout {
  readonly stage: Size;
  /** The crop frame inside the stage, in CSS pixels. */
  readonly frame: Rect;
}

/** A stage `width` wide: the frame fills it minus a margin, and the stage is as tall as the frame needs. */
export function stageLayout(width: number, aspect: number, pad: number = STAGE_PAD): StageLayout {
  const frameWidth = Math.max(1, width - 2 * pad);
  const frameHeight = frameWidth / aspect;
  return {
    stage: { width, height: frameHeight + 2 * pad },
    frame: { x: pad, y: pad, width: frameWidth, height: frameHeight },
  };
}

/** A pointer position on the stage as a frame fraction from the frame's centre (the anchor of a zoom). */
export function anchorOf(point: Point, frame: Rect): Point {
  return {
    x: (point.x - frame.x - frame.width / 2) / frame.width,
    y: (point.y - frame.y - frame.height / 2) / frame.height,
  };
}

// --- drawing and output ----------------------------------------------------------

/**
 * How to draw the photo into a frame: `translate(tx, ty)`, `rotate`, `scale`,
 * then the photo centred on the origin. The stage, the previews and the output
 * canvas all run this one transform on their own frame.
 */
export interface DrawTransform {
  readonly tx: number;
  readonly ty: number;
  readonly scale: number;
  readonly rotation: Rotation;
}

export function drawTransform(image: Size, view: CropView, aspect: number, frame: Rect): DrawTransform {
  return {
    tx: frame.x + frame.width / 2 + view.x * frame.width,
    ty: frame.y + frame.height / 2 + view.y * frame.height,
    // The frame is `aspect` units wide and 1 tall, so one unit is the frame's height in pixels.
    scale: scaleOf(image, view, aspect) * frame.height,
    rotation: view.rotation,
  };
}

/** How wide the frame is in source pixels: the sharpest the output can honestly be. */
export function visibleSourceWidth(image: Size, view: CropView, aspect: number): number {
  return aspect / scaleOf(image, view, aspect);
}

/**
 * The size of the encoded file: as wide as the cap allows, but never wider than
 * the source pixels the frame shows (no upscaling a small photo, and a deep
 * zoom into a big one is allowed to be sharper than a shallow one).
 */
export function outputSize(spec: CropSpec, image: Size, view: CropView): Size {
  const width = clamp(Math.round(visibleSourceWidth(image, view, spec.aspect)), 1, spec.maxWidth);
  return { width, height: Math.max(1, Math.round(width / spec.aspect)) };
}

/**
 * The size to decode a picked photo at while it is being cropped: its longest
 * side capped at `maxEdge`, never enlarged. A 48 MP photo is thereby never
 * painted onto a canvas again on every pointer move.
 */
export function workingSize(image: Size, maxEdge: number): Size {
  const longest = Math.max(image.width, image.height);
  if (longest <= maxEdge || longest <= 0) return image;
  const ratio = maxEdge / longest;
  return {
    width: Math.max(1, Math.round(image.width * ratio)),
    height: Math.max(1, Math.round(image.height * ratio)),
  };
}
