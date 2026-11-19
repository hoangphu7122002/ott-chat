import { vi } from 'vitest';
import type { AudioLike } from './voicePlayer';
import type { VoiceCapture, VoiceCaptureSession } from './voiceCapture';

/**
 * Fakes for the voice tests — a microphone, a recorder, an `<audio>` element.
 * They prove OUR logic (what is called, when, in which order). They cannot prove
 * what a real `MediaRecorder` writes, how iOS treats a backgrounded tab, or what a
 * WebView does with a permission prompt: those are the manual checks.
 */

type Spy = ReturnType<typeof vi.fn<() => void>>;

export interface FakeSessionControls {
  readonly session: VoiceCaptureSession;
  /** What `level()` returns (0..1). */
  level: number;
  /** The blob `stop()` resolves with. */
  blob: Blob;
  readonly spies: {
    readonly pause: Spy;
    readonly resume: Spy;
    readonly stop: Spy;
    readonly snapshot: Spy;
    readonly release: Spy;
  };
  /** The microphone was taken away (a call, an unplugged headset). */
  interrupt(): void;
}

export function createFakeSession(mimeType = 'audio/webm;codecs=opus'): FakeSessionControls {
  const listeners = new Set<() => void>();
  const controls: FakeSessionControls = {
    level: 0.5,
    blob: new Blob(['opus-bytes'], { type: mimeType }),
    spies: {
      pause: vi.fn<() => void>(),
      resume: vi.fn<() => void>(),
      stop: vi.fn<() => void>(),
      snapshot: vi.fn<() => void>(),
      release: vi.fn<() => void>(),
    },
    interrupt: () => {
      for (const listener of [...listeners]) listener();
    },
    session: {
      mimeType,
      pause: () => controls.spies.pause(),
      resume: () => controls.spies.resume(),
      stop: () => {
        controls.spies.stop();
        controls.spies.release();
        return Promise.resolve(controls.blob);
      },
      snapshot: () => {
        controls.spies.snapshot();
        return Promise.resolve(new Blob(['partial'], { type: mimeType }));
      },
      level: () => controls.level,
      onInterrupted: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      release: () => controls.spies.release(),
    },
  };
  return controls;
}

export interface FakeCaptureControls {
  readonly capture: VoiceCapture;
  readonly start: Spy;
  /** The sessions handed out, in order. */
  readonly sessions: FakeSessionControls[];
  supported: boolean;
  /** The next `start()` rejects with an error of this name (the browser's own, e.g. `NotAllowedError`). */
  rejectWith: string | null;
  /** The next `start()` stays pending until this is called. */
  hold(): { resolve(): void };
}

export function createFakeCapture(): FakeCaptureControls {
  let gate: Promise<void> | null = null;
  const controls: FakeCaptureControls = {
    supported: true,
    rejectWith: null,
    sessions: [],
    start: vi.fn<() => void>(),
    hold: () => {
      let resolve = (): void => undefined;
      gate = new Promise<void>((done) => {
        resolve = done;
      });
      return { resolve };
    },
    capture: {
      isSupported: () => controls.supported,
      start: async () => {
        controls.start();
        if (gate !== null) {
          const waiting = gate;
          gate = null;
          await waiting;
        }
        if (controls.rejectWith !== null) {
          const error = new Error('mic refused');
          error.name = controls.rejectWith;
          throw error;
        }
        const made = createFakeSession();
        controls.sessions.push(made);
        return made.session;
      },
    },
  };
  return controls;
}

/** An `<audio>` that records what the player does to it and lets a test fire its events. */
export class FakeAudio implements AudioLike {
  src = '';
  currentTime = 0;
  playbackRate = 1;
  preload = '';
  /** Real browsers report `Infinity` for a recorder's webm. The player must never read it. */
  duration = Number.POSITIVE_INFINITY;
  playCalls = 0;
  pauseCalls = 0;
  /** `play()` rejects with an error of this name, once. */
  rejectNextPlayWith: string | null = null;
  private readonly handlers = new Map<string, Set<() => void>>();

  play(): Promise<void> {
    this.playCalls += 1;
    if (this.rejectNextPlayWith !== null) {
      const error = new Error('play refused');
      error.name = this.rejectNextPlayWith;
      this.rejectNextPlayWith = null;
      return Promise.reject(error);
    }
    return Promise.resolve();
  }
  pause(): void {
    this.pauseCalls += 1;
  }
  load(): void {
    // A real element fires nothing visible here that the player depends on.
  }
  removeAttribute(name: string): void {
    if (name === 'src') this.src = '';
  }
  addEventListener(type: string, listener: () => void): void {
    const set = this.handlers.get(type) ?? new Set<() => void>();
    set.add(listener);
    this.handlers.set(type, set);
  }
  removeEventListener(type: string, listener: () => void): void {
    this.handlers.get(type)?.delete(listener);
  }
  fire(type: string): void {
    for (const listener of [...(this.handlers.get(type) ?? [])]) listener();
  }
}
