// Run: pnpm exec vitest run clients/web/src/modules/chat/media/posterFrame.test.ts
// No @chat/contract import here at all, and no jsdom — every DOM-shaped object
// this file touches (video, canvas, object URLs) is a fake the test supplies.
// Bare `vitest run` is enough; still not under `make ci` (issue #24).
import { describe, expect, it, vi } from 'vitest';
import type {
  CanvasLike,
  CanvasRenderingContext2DLike,
  CapturePosterFrameDeps,
  VideoLike,
} from './posterFrame';
import { PosterFrameError, capturePosterFrame, drawPosterFrame } from './posterFrame';

function fakeCanvas(options: { hasContext?: boolean; blobFails?: boolean } = {}): CanvasLike {
  const { hasContext = true, blobFails = false } = options;
  const ctx: CanvasRenderingContext2DLike = { drawImage: vi.fn() };
  return {
    width: 0,
    height: 0,
    getContext: () => (hasContext ? ctx : null),
    toBlob: (callback) => callback(blobFails ? null : new Blob(['jpeg-bytes'])),
  };
}

describe('drawPosterFrame', () => {
  it('sizes the canvas to the video frame and exports a blob', async () => {
    const canvas = fakeCanvas();
    const source = { videoWidth: 640, videoHeight: 360 } as never;

    const blob = await drawPosterFrame(source, canvas);

    expect(canvas.width).toBe(640);
    expect(canvas.height).toBe(360);
    expect(blob).toBeInstanceOf(Blob);
  });

  it('draws the source onto the context at (0,0), full frame size', async () => {
    const drawImage = vi.fn();
    const canvas: CanvasLike = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage }),
      toBlob: (callback) => callback(new Blob(['jpeg-bytes'])),
    };
    const source = { videoWidth: 320, videoHeight: 180 } as never;

    await drawPosterFrame(source, canvas);

    expect(drawImage).toHaveBeenCalledWith(source, 0, 0, 320, 180);
  });

  it('rejects with PosterFrameError when the canvas has no 2d context', async () => {
    const canvas = fakeCanvas({ hasContext: false });
    const source = { videoWidth: 100, videoHeight: 100 } as never;

    await expect(drawPosterFrame(source, canvas)).rejects.toBeInstanceOf(PosterFrameError);
  });

  it('rejects with PosterFrameError when toBlob produces nothing', async () => {
    const canvas = fakeCanvas({ blobFails: true });
    const source = { videoWidth: 100, videoHeight: 100 } as never;

    await expect(drawPosterFrame(source, canvas)).rejects.toBeInstanceOf(PosterFrameError);
  });
});

/** A fake `<video>` — fires the same event sequence a real one does, on command from the test. */
function fakeVideo(overrides: Partial<VideoLike> = {}): VideoLike {
  const video: VideoLike = {
    videoWidth: 640,
    videoHeight: 360,
    src: '',
    currentTime: 0,
    duration: 12.5,
    onloadedmetadata: null,
    onseeked: null,
    onerror: null,
    ...overrides,
  } as VideoLike;
  return video;
}

function fakeDeps(video: VideoLike, canvas: CanvasLike = fakeCanvas()): CapturePosterFrameDeps {
  return {
    createVideo: () => video,
    createCanvas: () => canvas,
    createObjectUrl: () => 'blob:fake-object-url',
    revokeObjectUrl: vi.fn(),
  };
}

describe('capturePosterFrame', () => {
  it('seeks to atSeconds, draws that frame, and returns the poster plus the duration', async () => {
    const video = fakeVideo();
    const deps = fakeDeps(video);

    const promise = capturePosterFrame(new Blob(['video-bytes']), 3, deps);

    // Simulate the browser's own event order: metadata, then the seek lands.
    video.onloadedmetadata?.();
    expect(video.currentTime).toBe(3);
    video.onseeked?.();

    const result = await promise;
    expect(result.blob).toBeInstanceOf(Blob);
    expect(result.durationMs).toBe(12500);
  });

  it('clamps the seek target to just before the end of a video shorter than atSeconds', async () => {
    const video = fakeVideo({ duration: 2 });
    const deps = fakeDeps(video);

    const promise = capturePosterFrame(new Blob(['video-bytes']), 18, deps);
    video.onloadedmetadata?.();
    expect(video.currentTime).toBeCloseTo(1.9);
    video.onseeked?.();

    await promise;
  });

  it('revokes the object URL once capture settles, on success', async () => {
    const video = fakeVideo();
    const revokeObjectUrl = vi.fn();
    const deps = { ...fakeDeps(video), revokeObjectUrl };

    const promise = capturePosterFrame(new Blob(['video-bytes']), 1, deps);
    video.onloadedmetadata?.();
    video.onseeked?.();
    await promise;

    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:fake-object-url');
  });

  it('rejects with PosterFrameError, and still revokes the object URL, when the video fails to load', async () => {
    const video = fakeVideo();
    const revokeObjectUrl = vi.fn();
    const deps = { ...fakeDeps(video), revokeObjectUrl };

    const promise = capturePosterFrame(new Blob(['not a video']), 1, deps);
    video.onerror?.();

    await expect(promise).rejects.toBeInstanceOf(PosterFrameError);
    expect(revokeObjectUrl).toHaveBeenCalledWith('blob:fake-object-url');
  });

  it('rejects when the canvas draw itself fails, without hanging', async () => {
    const video = fakeVideo();
    const canvas = fakeCanvas({ hasContext: false });
    const deps = fakeDeps(video, canvas);

    const promise = capturePosterFrame(new Blob(['video-bytes']), 1, deps);
    video.onloadedmetadata?.();
    video.onseeked?.();

    await expect(promise).rejects.toBeInstanceOf(PosterFrameError);
  });
});
