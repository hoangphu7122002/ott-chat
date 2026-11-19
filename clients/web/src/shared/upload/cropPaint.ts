import { CROP_BACKGROUND, drawTransform } from './cropModel';
import type { CropShape, CropView, DrawTransform, Rect, Size, StageLayout } from './cropModel';

/**
 * Painting a crop (D-166). The stage, the live previews and the encoded file are
 * three canvases that must show the same picture, so they run **one** function:
 * `paintPhoto` applies a `DrawTransform` from `cropModel.ts`, and what differs
 * between them is only the frame it is given. What is painted around the photo
 * (the dim, the outline) is `paintStage`'s alone.
 *
 * Takes a `CanvasRenderingContext2D` rather than a canvas so a test can hand it
 * a recorder; nothing here reads the DOM.
 */

const DIM = 'rgba(15, 23, 42, 0.6)';
const OUTLINE = 'rgba(255, 255, 255, 0.95)';
/** The corner radius of the soft-square and banner frames, in CSS pixels. */
export const FRAME_RADIUS = 12;

/**
 * Draws `source` (`image.width` x `image.height` pixels) turned, scaled and
 * placed by `transform`, with its centre on the transform's origin.
 */
export function paintPhoto(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  image: Size,
  transform: DrawTransform,
): void {
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.translate(transform.tx, transform.ty);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(transform.scale, transform.scale);
  ctx.drawImage(source, -image.width / 2, -image.height / 2, image.width, image.height);
  ctx.restore();
}

/**
 * The frame's outline as the current path: a circle, or a rounded rectangle
 * built from arcs (`roundRect` is newer than the oldest WebView this app ships in).
 */
export function framePath(ctx: CanvasRenderingContext2D, frame: Rect, shape: CropShape): void {
  if (shape === 'circle') {
    ctx.moveTo(frame.x + frame.width, frame.y + frame.height / 2);
    ctx.arc(
      frame.x + frame.width / 2,
      frame.y + frame.height / 2,
      Math.min(frame.width, frame.height) / 2,
      0,
      Math.PI * 2,
    );
    ctx.closePath();
    return;
  }
  const radius = Math.min(FRAME_RADIUS, frame.width / 2, frame.height / 2);
  const right = frame.x + frame.width;
  const bottom = frame.y + frame.height;
  ctx.moveTo(frame.x + radius, frame.y);
  ctx.arcTo(right, frame.y, right, bottom, radius);
  ctx.arcTo(right, bottom, frame.x, bottom, radius);
  ctx.arcTo(frame.x, bottom, frame.x, frame.y, radius);
  ctx.arcTo(frame.x, frame.y, right, frame.y, radius);
  ctx.closePath();
}

/**
 * The editing stage: the whole photo, the true crop shape cut out of a dimmed
 * ring, and an outline on the cut. `dpr` is the canvas's pixels per CSS pixel;
 * everything is drawn in CSS pixels.
 */
export function paintStage(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  image: Size,
  view: CropView,
  aspect: number,
  layout: StageLayout,
  shape: CropShape,
  dpr: number,
): void {
  const { stage, frame } = layout;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, stage.width, stage.height);

  // What Fit leaves empty is the colour the file will have there.
  ctx.fillStyle = CROP_BACKGROUND;
  ctx.fillRect(0, 0, stage.width, stage.height);
  paintPhoto(ctx, source, image, drawTransform(image, view, aspect, frame));

  // Dim everything outside the frame: the stage rectangle with the frame cut out (even-odd).
  ctx.beginPath();
  ctx.rect(0, 0, stage.width, stage.height);
  framePath(ctx, frame, shape);
  ctx.fillStyle = DIM;
  ctx.fill('evenodd');

  ctx.beginPath();
  framePath(ctx, frame, shape);
  ctx.lineWidth = 2;
  ctx.strokeStyle = OUTLINE;
  ctx.stroke();
}

/**
 * A live preview at the size the crop will really be shown: the same view, a
 * smaller frame. The element that holds it supplies the shape (a circle is
 * `rounded-full` on the canvas).
 */
export function paintPreview(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  image: Size,
  view: CropView,
  aspect: number,
  size: Size,
  dpr: number,
): void {
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = CROP_BACKGROUND;
  ctx.fillRect(0, 0, size.width, size.height);
  paintPhoto(ctx, source, image, drawTransform(image, view, aspect, { x: 0, y: 0, ...size }));
}
