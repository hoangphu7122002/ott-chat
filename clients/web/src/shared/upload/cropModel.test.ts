import { describe, expect, it } from 'vitest';
import {
  AVATAR_CROP,
  COVER_CROP,
  PAN_KEY_STEP,
  ZOOM_KEY_STEP,
  ZOOM_MAX,
  anchorOf,
  clampView,
  coverage,
  cropSpecFor,
  drawTransform,
  fillView,
  fillZoom,
  fitScale,
  fitView,
  maxZoom,
  outputSize,
  panBy,
  pinchFactor,
  rotateView,
  rotatedSize,
  stageLayout,
  viewAfterKey,
  visibleSourceWidth,
  wheelZoomFactor,
  workingSize,
  zoomBy,
  zoomText,
  zoomTo,
} from './cropModel';
import type { CropView, Size } from './cropModel';

const SQUARE = 1;
const BANNER = 3;
/** A wide screenshot, the case that started this: 1920 x 1080. */
const SHOT: Size = { width: 1920, height: 1080 };
/** A phone portrait. */
const PORTRAIT: Size = { width: 3000, height: 4000 };

const close = (actual: number, expected: number, digits = 6) => expect(actual).toBeCloseTo(expected, digits);

describe('the crop specs', () => {
  it('crop an avatar square and a cover 3:1, at the sizes the server expects', () => {
    expect(AVATAR_CROP).toEqual({ aspect: 1, maxWidth: 512, maxBytes: 512 * 1024 });
    expect(COVER_CROP).toEqual({ aspect: 3, maxWidth: 1500, maxBytes: 512 * 1024 });
    expect(cropSpecFor('circle')).toBe(AVATAR_CROP);
    expect(cropSpecFor('square')).toBe(AVATAR_CROP);
    expect(cropSpecFor('banner')).toBe(COVER_CROP);
  });
});

describe('rotatedSize', () => {
  it('swaps the sides on a quarter turn and not on a half turn', () => {
    expect(rotatedSize(SHOT, 0)).toEqual(SHOT);
    expect(rotatedSize(SHOT, 90)).toEqual({ width: 1080, height: 1920 });
    expect(rotatedSize(SHOT, 180)).toEqual(SHOT);
    expect(rotatedSize(SHOT, 270)).toEqual({ width: 1080, height: 1920 });
  });
});

describe('Fit and Fill', () => {
  it('Fit shows the whole photo: it spans the frame on its long axis and less on the other', () => {
    const covered = coverage(SHOT, fitView(), SQUARE);
    close(covered.x, 1);
    expect(covered.y).toBeLessThan(1);
    close(covered.y, 1080 / 1920);
  });

  it('Fill covers the whole frame on both axes, touching it on the short one', () => {
    const covered = coverage(SHOT, fillView(SHOT, SQUARE), SQUARE);
    close(covered.y, 1);
    close(covered.x, 1920 / 1080);
  });

  it('Fill is the zoom at which Fit becomes cover: 16:9 into a square is 16/9, into a 3:1 banner it is 3/(16/9)', () => {
    close(fillZoom(SHOT, 0, SQUARE), 1920 / 1080);
    close(fillZoom(SHOT, 0, BANNER), 3 / (1920 / 1080));
  });

  it('a photo already the frame’s shape has Fit equal to Fill', () => {
    close(fillZoom({ width: 900, height: 900 }, 0, SQUARE), 1);
    close(fillZoom({ width: 900, height: 300 }, 0, BANNER), 1);
  });

  it('Fill never falls below Fit, whichever way the photo is longer', () => {
    for (const image of [SHOT, PORTRAIT, { width: 100, height: 100 }, { width: 50, height: 4000 }]) {
      for (const aspect of [SQUARE, BANNER]) expect(fillZoom(image, 0, aspect)).toBeGreaterThanOrEqual(1);
    }
  });

  it('fitScale scales the rotated photo, so a quarter turn changes it', () => {
    close(fitScale(SHOT, 0, SQUARE), 1 / 1920);
    close(fitScale(SHOT, 90, SQUARE), 1 / 1920); // 1080 x 1920 turned: height is the long side
    close(fitScale(SHOT, 0, BANNER), 1 / 1080);
    close(fitScale(SHOT, 90, BANNER), 1 / 1920);
  });
});

describe('maxZoom', () => {
  it('is 4x for an ordinary photo', () => {
    expect(maxZoom(SHOT, 0, SQUARE)).toBe(ZOOM_MAX);
    expect(maxZoom(PORTRAIT, 0, BANNER)).toBe(ZOOM_MAX);
  });

  it('grows when Fill needs more than 4x, so Fill is always reachable', () => {
    const panorama: Size = { width: 6000, height: 400 }; // 15:1 in a square
    expect(fillZoom(panorama, 0, SQUARE)).toBeCloseTo(15);
    expect(maxZoom(panorama, 0, SQUARE)).toBeCloseTo(15);
  });
});

describe('clampView — the photo never leaves the frame', () => {
  it('lets a Fill photo move only as far as its overhang', () => {
    const fill = fillView(SHOT, SQUARE);
    // 16:9 into a square covers 1.78 widths: 0.389 of a frame to either side.
    const overhang = (1920 / 1080 - 1) / 2;
    const left = clampView({ ...fill, x: -5, y: 0.3 }, SHOT, SQUARE);
    const right = clampView({ ...fill, x: 5, y: 0 }, SHOT, SQUARE);
    close(left.x, -overhang);
    close(right.x, overhang);
    // The short axis exactly fills the frame: there is nowhere to go.
    close(left.y, 0);
  });

  it('pins a Fit photo to the centre on the axis where it is smaller than the frame', () => {
    const view = clampView({ ...fitView(), x: 0.4, y: 0.4 }, SHOT, SQUARE);
    close(view.x, 0);
    close(view.y, 0);
  });

  it('allows more room the further it is zoomed, on both axes', () => {
    const view = clampView({ zoom: 4, rotation: 0, x: 99, y: -99 }, SHOT, SQUARE);
    const covered = coverage(SHOT, view, SQUARE);
    close(view.x, (covered.x - 1) / 2);
    close(view.y, -(covered.y - 1) / 2);
  });

  it('keeps the zoom inside 1..max', () => {
    expect(clampView({ ...fitView(), zoom: 0.2 }, SHOT, SQUARE).zoom).toBe(1);
    expect(clampView({ ...fitView(), zoom: 99 }, SHOT, SQUARE).zoom).toBe(ZOOM_MAX);
  });

  it('holds on a banner: the frame stays covered after any clamp, at any zoom', () => {
    for (const zoom of [1, 1.7, 3, 4]) {
      const view = clampView({ zoom, rotation: 0, x: 10, y: 10 }, PORTRAIT, BANNER);
      const covered = coverage(PORTRAIT, view, BANNER);
      // Every edge of the photo is on or beyond the matching edge of the frame, or the axis is centred.
      if (covered.x >= 1) expect(Math.abs(view.x)).toBeLessThanOrEqual((covered.x - 1) / 2 + 1e-9);
      else close(view.x, 0);
      if (covered.y >= 1) expect(Math.abs(view.y)).toBeLessThanOrEqual((covered.y - 1) / 2 + 1e-9);
      else close(view.y, 0);
    }
  });
});

describe('rotateView', () => {
  it('turns a quarter clockwise, four times round to where it started', () => {
    let view: CropView = fillView(SHOT, SQUARE);
    const seen: number[] = [];
    for (let turn = 0; turn < 4; turn += 1) {
      view = rotateView(view, SHOT, SQUARE);
      seen.push(view.rotation);
    }
    expect(seen).toEqual([90, 180, 270, 0]);
  });

  it('starts the turned photo filled and centred, on the new axes', () => {
    const turned = rotateView({ zoom: 3, rotation: 0, x: 0.2, y: 0.1 }, SHOT, BANNER);
    expect(turned.rotation).toBe(90);
    expect(turned).toEqual(fillView(SHOT, BANNER, 90));
    // A landscape photo turned upright is far taller than a banner: Fill is a big zoom.
    expect(turned.zoom).toBeGreaterThan(fillZoom(SHOT, 0, BANNER));
  });
});

describe('panBy', () => {
  it('moves by a fraction of the frame and stays inside', () => {
    const fill = fillView(SHOT, SQUARE);
    close(panBy(fill, 0.1, 0, SHOT, SQUARE).x, 0.1);
    close(panBy(fill, 5, 0, SHOT, SQUARE).x, (1920 / 1080 - 1) / 2);
  });
});

describe('zoomTo and zoomBy', () => {
  it('about the centre leaves a centred photo centred', () => {
    const view = zoomTo(fillView(SHOT, SQUARE), 3, SHOT, SQUARE);
    expect(view.zoom).toBe(3);
    close(view.x, 0);
    close(view.y, 0);
  });

  it('about a point keeps the photo under that point where it is', () => {
    const start: CropView = { zoom: 2, rotation: 0, x: 0.1, y: 0 };
    const anchor = { x: 0.3, y: -0.2 };
    // Where the photo's centre sits relative to the anchor scales with the zoom.
    const next = zoomTo(start, 3, PORTRAIT, SQUARE, anchor);
    close(next.x, anchor.x - (anchor.x - start.x) * 1.5, 5);
    close(next.y, anchor.y - (anchor.y - start.y) * 1.5, 5);
  });

  it('is clamped: zooming back out to Fit centres the photo again', () => {
    const zoomed = zoomTo(fillView(PORTRAIT, SQUARE), 4, PORTRAIT, SQUARE, { x: 0.4, y: 0.4 });
    const out = zoomTo(zoomed, 1, PORTRAIT, SQUARE, { x: 0.4, y: 0.4 });
    expect(out.zoom).toBe(1);
    close(out.x, 0);
    expect(coverage(PORTRAIT, out, SQUARE).y).toBeGreaterThanOrEqual(1);
  });

  it('refuses to zoom past either end', () => {
    expect(zoomTo(fitView(), 40, SHOT, SQUARE).zoom).toBe(ZOOM_MAX);
    expect(zoomTo(fillView(SHOT, SQUARE), 0, SHOT, SQUARE).zoom).toBe(1);
  });

  it('zoomBy multiplies', () => {
    expect(zoomBy({ ...fitView(), zoom: 2 }, 1.5, PORTRAIT, SQUARE).zoom).toBe(3);
  });
});

describe('wheelZoomFactor and pinchFactor', () => {
  it('a wheel notch away from you zooms out, towards you zooms in', () => {
    expect(wheelZoomFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false })).toBeLessThan(1);
    expect(wheelZoomFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false })).toBeGreaterThan(1);
    expect(wheelZoomFactor({ deltaY: 0, deltaMode: 0, ctrlKey: false })).toBe(1);
  });

  it('a trackpad pinch (ctrlKey) is steeper than a plain wheel for the same delta', () => {
    const wheel = wheelZoomFactor({ deltaY: -5, deltaMode: 0, ctrlKey: false });
    const pinch = wheelZoomFactor({ deltaY: -5, deltaMode: 0, ctrlKey: true });
    expect(pinch).toBeGreaterThan(wheel);
  });

  it('turns lines and pages into pixels, and never jumps more than 2x or 0.5x', () => {
    const lines = wheelZoomFactor({ deltaY: -3, deltaMode: 1, ctrlKey: false });
    const pixels = wheelZoomFactor({ deltaY: -48, deltaMode: 0, ctrlKey: false });
    close(lines, pixels);
    expect(wheelZoomFactor({ deltaY: -1e6, deltaMode: 0, ctrlKey: false })).toBe(2);
    expect(wheelZoomFactor({ deltaY: 1e6, deltaMode: 2, ctrlKey: true })).toBe(0.5);
  });

  it('a pinch is the ratio of the finger gaps, and 1 when a gap is unknown', () => {
    expect(pinchFactor(100, 200)).toBe(2);
    expect(pinchFactor(200, 100)).toBe(0.5);
    expect(pinchFactor(0, 100)).toBe(1);
    expect(pinchFactor(100, 0)).toBe(1);
  });
});

describe('viewAfterKey', () => {
  const view = zoomTo(fillView(PORTRAIT, SQUARE), 2, PORTRAIT, SQUARE);

  it('arrows move the photo the way a finger would, by one step', () => {
    close(viewAfterKey(view, 'ArrowRight', PORTRAIT, SQUARE)?.x ?? NaN, view.x + PAN_KEY_STEP);
    close(viewAfterKey(view, 'ArrowLeft', PORTRAIT, SQUARE)?.x ?? NaN, view.x - PAN_KEY_STEP);
    close(viewAfterKey(view, 'ArrowDown', PORTRAIT, SQUARE)?.y ?? NaN, view.y + PAN_KEY_STEP);
    close(viewAfterKey(view, 'ArrowUp', PORTRAIT, SQUARE)?.y ?? NaN, view.y - PAN_KEY_STEP);
  });

  it('+ and - zoom by one step, = counts as + (no shift needed), and the ends hold', () => {
    expect(viewAfterKey(view, '+', PORTRAIT, SQUARE)?.zoom).toBe(view.zoom + ZOOM_KEY_STEP);
    expect(viewAfterKey(view, '=', PORTRAIT, SQUARE)?.zoom).toBe(view.zoom + ZOOM_KEY_STEP);
    expect(viewAfterKey(view, '-', PORTRAIT, SQUARE)?.zoom).toBe(view.zoom - ZOOM_KEY_STEP);
    expect(viewAfterKey({ ...view, zoom: ZOOM_MAX }, '+', PORTRAIT, SQUARE)?.zoom).toBe(ZOOM_MAX);
    expect(viewAfterKey(fitView(), '-', PORTRAIT, SQUARE)?.zoom).toBe(1);
  });

  it('Home resets to Fill; any other key is not ours', () => {
    expect(viewAfterKey({ ...view, rotation: 90 }, 'Home', PORTRAIT, SQUARE)).toEqual(
      fillView(PORTRAIT, SQUARE, 90),
    );
    expect(viewAfterKey(view, 'a', PORTRAIT, SQUARE)).toBeNull();
    expect(viewAfterKey(view, 'Tab', PORTRAIT, SQUARE)).toBeNull();
  });
});

describe('zoomText', () => {
  it('rounds to one decimal', () => {
    expect(zoomText(1)).toBe('1');
    expect(zoomText(2.5000001)).toBe('2.5');
    expect(zoomText(3.14159)).toBe('3.1');
  });
});

describe('the stage', () => {
  it('is a square for an avatar and a wide strip for a cover, the frame inset by the margin', () => {
    const avatar = stageLayout(320, 1, 20);
    expect(avatar.frame).toEqual({ x: 20, y: 20, width: 280, height: 280 });
    expect(avatar.stage).toEqual({ width: 320, height: 320 });

    const cover = stageLayout(360, 3, 20);
    expect(cover.frame.width).toBe(320);
    close(cover.frame.height, 320 / 3);
    close(cover.stage.height, 320 / 3 + 40);
  });

  it('turns a pointer position into a frame fraction from the frame centre', () => {
    const { frame } = stageLayout(320, 1, 20);
    expect(anchorOf({ x: 160, y: 160 }, frame)).toEqual({ x: 0, y: 0 });
    expect(anchorOf({ x: 300, y: 20 }, frame)).toEqual({ x: 0.5, y: -0.5 });
  });
});

describe('drawTransform', () => {
  it('centres a filled photo on the frame, scaled so the short side meets the frame', () => {
    const frame = { x: 20, y: 20, width: 280, height: 280 };
    const transform = drawTransform(SHOT, fillView(SHOT, SQUARE), SQUARE, frame);
    expect(transform.tx).toBe(160);
    expect(transform.ty).toBe(160);
    close(transform.scale, 280 / 1080);
    expect(transform.rotation).toBe(0);
  });

  it('is the same picture at any frame size: only the scale and offsets change', () => {
    const view: CropView = { zoom: 2, rotation: 90, x: 0.1, y: -0.05 };
    const small = drawTransform(PORTRAIT, view, SQUARE, { x: 0, y: 0, width: 96, height: 96 });
    const large = drawTransform(PORTRAIT, view, SQUARE, { x: 0, y: 0, width: 512, height: 512 });
    close(large.scale / small.scale, 512 / 96);
    close(large.tx / small.tx, 512 / 96);
    close(large.ty / small.ty, 512 / 96);
  });

  it('puts a banner’s photo off-centre by a fraction of the frame width and height', () => {
    const frame = { x: 0, y: 0, width: 300, height: 100 };
    const transform = drawTransform(PORTRAIT, { zoom: 2, rotation: 0, x: 0.1, y: 0.2 }, BANNER, frame);
    expect(transform.tx).toBe(150 + 30);
    expect(transform.ty).toBe(50 + 20);
  });
});

describe('outputSize', () => {
  it('is the cap when the frame shows more source pixels than the cap', () => {
    expect(outputSize(AVATAR_CROP, PORTRAIT, fillView(PORTRAIT, SQUARE))).toEqual({
      width: 512,
      height: 512,
    });
    expect(outputSize(COVER_CROP, PORTRAIT, fillView(PORTRAIT, BANNER))).toEqual({
      width: 1500,
      height: 500,
    });
  });

  it('never upscales: a small photo gives a small file', () => {
    const tiny: Size = { width: 200, height: 200 };
    expect(outputSize(AVATAR_CROP, tiny, fillView(tiny, SQUARE))).toEqual({ width: 200, height: 200 });
  });

  it('shrinks as you zoom into a small photo, since the frame then shows fewer source pixels', () => {
    const photo: Size = { width: 800, height: 800 };
    const wide = outputSize(AVATAR_CROP, photo, fillView(photo, SQUARE));
    const deep = outputSize(AVATAR_CROP, photo, zoomTo(fillView(photo, SQUARE), 4, photo, SQUARE));
    expect(deep.width).toBe(200);
    expect(wide.width).toBe(512);
  });

  it('keeps the banner 3:1 whatever the width', () => {
    const photo: Size = { width: 900, height: 900 };
    const size = outputSize(COVER_CROP, photo, fillView(photo, BANNER));
    expect(size).toEqual({ width: 900, height: 300 });
  });

  it('counts Fit’s empty bands as frame, so a wide shot in a circle is as wide as the shot', () => {
    const fit = visibleSourceWidth(SHOT, fitView(), SQUARE);
    close(fit, 1920);
    expect(outputSize(AVATAR_CROP, SHOT, fitView())).toEqual({ width: 512, height: 512 });
  });
});

describe('workingSize', () => {
  it('leaves a photo within the edge alone and never enlarges one', () => {
    expect(workingSize({ width: 1000, height: 800 }, 1600)).toEqual({ width: 1000, height: 800 });
    expect(workingSize({ width: 1600, height: 900 }, 1600)).toEqual({ width: 1600, height: 900 });
  });

  it('scales the long side to the edge and keeps the ratio', () => {
    expect(workingSize({ width: 8000, height: 6000 }, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(workingSize({ width: 3000, height: 12000 }, 1600)).toEqual({ width: 400, height: 1600 });
  });

  it('never rounds a side to nothing', () => {
    expect(workingSize({ width: 100000, height: 10 }, 1600).height).toBe(1);
  });
});
