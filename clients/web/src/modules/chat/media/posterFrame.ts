/**
 * The video's poster frame, drawn client-side with `<canvas>` before upload
 * (FR-5.8, D-52). **There is no transcoding anywhere in this system, and there
 * never will be** (D-51 — ffmpeg needs more than Lambda's 15 minutes and more
 * CPU than it is worth). This is how a video gets a poster frame for free:
 * seek to a frame, draw it, export it as its own object, and its key rides on
 * `MediaDto.posterKey`.
 *
 * Split into two layers so the DOM orchestration (creating a hidden
 * `<video>`, waiting for it to seek) and the actual draw can be tested
 * separately:
 *
 *  - `drawPosterFrame` — draw a already-seeked video frame onto a canvas and
 *    export it. Takes both as parameters, so a test fakes both without a real
 *    `<canvas>` or a real video file (jsdom is not installed in this client).
 *  - `capturePosterFrame` — loads `file` into a hidden `<video>`, seeks to
 *    `atSeconds`, then calls `drawPosterFrame`. The browser API calls it needs
 *    (`document.createElement`, `URL.createObjectURL`) are all injectable, so
 *    a test can fake the whole pipeline the same way it fakes the canvas.
 */

/** The minimal shape `drawPosterFrame` needs from a video element or frame. */
export interface PosterFrameSource {
  readonly videoWidth: number;
  readonly videoHeight: number;
}

/** The minimal shape of a 2D drawing context this module uses. */
export interface CanvasRenderingContext2DLike {
  drawImage(source: CanvasImageSource, dx: number, dy: number, dw: number, dh: number): void;
}

/** The minimal shape of a canvas this module uses — real `HTMLCanvasElement` satisfies it. */
export interface CanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): CanvasRenderingContext2DLike | null;
  toBlob(callback: (blob: Blob | null) => void, type?: string, quality?: number): void;
}

export class PosterFrameError extends Error {}

/**
 * Draws `source` (already seeked to the frame that will become the poster)
 * onto `canvas`, sized to the video's own dimensions, and exports it as a
 * JPEG. Pure aside from the two objects it is handed — no `document`, no
 * network, no timers — so a test can fake both.
 */
export function drawPosterFrame(source: PosterFrameSource, canvas: CanvasLike): Promise<Blob> {
  canvas.width = source.videoWidth;
  canvas.height = source.videoHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new PosterFrameError('2d canvas context unavailable'));

  // `source` is only required to structurally have `videoWidth`/`videoHeight`
  // here (so a test can fake it without a real `<video>`) — in production it
  // is always a real `HTMLVideoElement`, which is a real `CanvasImageSource`.
  // The cast is the seam; the real DOM call underneath it is unchanged.
  ctx.drawImage(source as unknown as CanvasImageSource, 0, 0, canvas.width, canvas.height);

  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new PosterFrameError('canvas.toBlob produced no blob'));
    }, 'image/jpeg');
  });
}

/** The subset of `HTMLVideoElement` this module drives, isolated so a test can fake it. */
export interface VideoLike extends PosterFrameSource {
  src: string;
  currentTime: number;
  /** Seconds. `NaN` until `onloadedmetadata` has fired, same as a real `<video>`. */
  duration: number;
  onloadedmetadata: (() => void) | null;
  onseeked: (() => void) | null;
  onerror: (() => void) | null;
}

/** What `capturePosterFrame` needs from the browser, all injectable for a test. */
export interface CapturePosterFrameDeps {
  createVideo(): VideoLike;
  createCanvas(): CanvasLike;
  createObjectUrl(file: Blob): string;
  revokeObjectUrl(url: string): void;
}

const domDeps: CapturePosterFrameDeps = {
  // A real `HTMLVideoElement`'s event handler properties are typed to take an
  // `Event` argument (DOM lib); `VideoLike`'s are zero-arg, which is all
  // `capturePosterFrame` ever calls them with — the two are compatible at
  // runtime (JS ignores an argument a callback does not declare) but not
  // structurally identical to the compiler, hence the cast.
  createVideo: () => document.createElement('video') as unknown as VideoLike,
  createCanvas: () => document.createElement('canvas'),
  createObjectUrl: (file) => URL.createObjectURL(file),
  revokeObjectUrl: (url) => URL.revokeObjectURL(url),
};

export interface CapturedPosterFrame {
  readonly blob: Blob;
  /** Milliseconds — rides on `MediaDto.durationMs`. */
  readonly durationMs: number;
}

/**
 * Loads `file` into a hidden, unmounted `<video>`, seeks to `atSeconds` (or
 * the video's own start if it is shorter), draws that frame, and returns both
 * the poster JPEG and the video's duration. `deps` defaults to the real DOM;
 * a test injects fakes for all four so the whole pipeline runs without a
 * browser (jsdom is not installed in this client — see `testing-frontend`).
 */
export function capturePosterFrame(
  file: Blob,
  atSeconds = 0,
  deps: CapturePosterFrameDeps = domDeps,
): Promise<CapturedPosterFrame> {
  return new Promise((resolve, reject) => {
    const video = deps.createVideo();
    const objectUrl = deps.createObjectUrl(file);
    let settled = false;

    const cleanup = () => {
      deps.revokeObjectUrl(objectUrl);
      video.onloadedmetadata = null;
      video.onseeked = null;
      video.onerror = null;
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    video.onerror = () => fail(new PosterFrameError('video failed to load for poster capture'));

    video.onloadedmetadata = () => {
      // A video shorter than `atSeconds` still gets a poster — clamp to just
      // before the end rather than seeking past it and never firing `onseeked`.
      const duration = Number.isFinite(video.duration) ? video.duration : atSeconds;
      video.currentTime = Math.min(atSeconds, Math.max(duration - 0.1, 0));
    };

    // `onseeked` can in principle fire more than once; only the first attempt
    // should start a draw. `settled` itself is set by `fail`/the success path
    // below, once the draw actually finishes — not here, or a draw that fails
    // would find `settled` already true and `fail` would silently no-op.
    let seeking = false;

    video.onseeked = () => {
      if (seeking || settled) return;
      seeking = true;
      const durationMs = Math.round((Number.isFinite(video.duration) ? video.duration : 0) * 1000);
      void drawPosterFrame(video, deps.createCanvas())
        .then((blob) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve({ blob, durationMs });
        })
        .catch((error: unknown) =>
          fail(error instanceof Error ? error : new PosterFrameError(String(error))),
        );
    };

    video.src = objectUrl;
  });
}
