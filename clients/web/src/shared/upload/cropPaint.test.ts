import { describe, expect, it } from 'vitest';
import { fillView, stageLayout } from './cropModel';
import { framePath, paintPhoto, paintPreview, paintStage } from './cropPaint';

/** A 2D context that records what it was asked to do, in order. */
function recorder() {
  const calls: Array<[string, ...unknown[]]> = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const ctx = new Proxy(
    {},
    {
      get: (_target, property: string) => record(property),
      set: (_target, property: string, value: unknown) => {
        calls.push([`set ${property}`, value]);
        return true;
      },
    },
  ) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, names: () => calls.map(([name]) => name) };
}

const SHOT = { width: 1920, height: 1080 };

describe('paintPhoto', () => {
  it('translates to the photo centre, turns, scales, and draws the photo centred on the origin', () => {
    const { ctx, calls } = recorder();
    paintPhoto(ctx, 'bitmap' as unknown as CanvasImageSource, SHOT, {
      tx: 100,
      ty: 50,
      scale: 0.5,
      rotation: 90,
    });

    expect(calls.map(([name]) => name).filter((name) => !name.startsWith('set '))).toEqual([
      'save',
      'translate',
      'rotate',
      'scale',
      'drawImage',
      'restore',
    ]);
    expect(calls.find(([name]) => name === 'translate')?.slice(1)).toEqual([100, 50]);
    expect(calls.find(([name]) => name === 'rotate')?.[1]).toBeCloseTo(Math.PI / 2);
    expect(calls.find(([name]) => name === 'scale')?.slice(1)).toEqual([0.5, 0.5]);
    expect(calls.find(([name]) => name === 'drawImage')?.slice(1)).toEqual([
      'bitmap',
      -960,
      -540,
      1920,
      1080,
    ]);
  });
});

describe('framePath', () => {
  it('is one arc for a circle and four corners for a soft rectangle', () => {
    const circle = recorder();
    framePath(circle.ctx, { x: 20, y: 20, width: 280, height: 280 }, 'circle');
    expect(circle.names()).toContain('arc');
    expect(circle.calls.find(([name]) => name === 'arc')?.slice(1, 4)).toEqual([160, 160, 140]);

    const banner = recorder();
    framePath(banner.ctx, { x: 20, y: 20, width: 320, height: 107 }, 'banner');
    expect(banner.names().filter((name) => name === 'arcTo')).toHaveLength(4);
  });
});

describe('paintStage', () => {
  it('paints the whole photo, then dims everything outside the frame (even-odd), then outlines the frame', () => {
    const { ctx, calls, names } = recorder();
    const layout = stageLayout(320, 1);
    paintStage(
      ctx,
      'bitmap' as unknown as CanvasImageSource,
      SHOT,
      fillView(SHOT, 1),
      1,
      layout,
      'circle',
      2,
    );

    // The pixel ratio is applied once, up front.
    expect(calls[0]).toEqual(['setTransform', 2, 0, 0, 2, 0, 0]);
    const order = names().filter((name) => ['drawImage', 'fill', 'stroke'].includes(name));
    expect(order).toEqual(['drawImage', 'fill', 'stroke']);
    // The dim is the stage rectangle with the frame cut out.
    expect(calls.find(([name]) => name === 'fill')?.[1]).toBe('evenodd');
    expect(calls.find(([name]) => name === 'rect')?.slice(1)).toEqual([0, 0, 320, 320]);
  });
});

describe('paintPreview', () => {
  it('draws the same view into a smaller frame, with no dim or outline', () => {
    const { ctx, names, calls } = recorder();
    paintPreview(
      ctx,
      'bitmap' as unknown as CanvasImageSource,
      SHOT,
      fillView(SHOT, 1),
      1,
      { width: 40, height: 40 },
      1,
    );

    expect(names()).toContain('drawImage');
    expect(names()).not.toContain('fill');
    expect(names()).not.toContain('stroke');
    // Filled 16:9 into 40 px: the 1080 px side meets the frame, centred.
    expect(calls.find(([name]) => name === 'scale')?.[1]).toBeCloseTo(40 / 1080);
    expect(calls.find(([name]) => name === 'translate')?.slice(1)).toEqual([20, 20]);
  });
});
