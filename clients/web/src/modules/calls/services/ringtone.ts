import type { Ringtone } from './call-controller';

/**
 * The ringtone (FR-14, D-153), synthesised with Web Audio — no audio asset to
 * ship, cache or license.
 *
 * **A browser will not play sound before the person has touched the page.**
 * An incoming call is the one moment the app must make noise nobody asked for,
 * so three things hold:
 *
 * 1. The `AudioContext` is created and resumed on the **first user gesture**
 *    anywhere in the app (`primeOnGesture`, installed once by `useCallSession`),
 *    so by the time a call arrives, a person who has used the app at all has
 *    already unlocked it.
 * 2. When it is still locked, `start` says `blocked: true` instead of failing
 *    quietly, and the incoming-call screen shows a pulsing ring and a "tap to
 *    turn on the ringtone" button: the visual fallback is not optional, it is
 *    the only thing a person who opened the tab from a notification gets.
 * 3. `vibrate` is tried too — on a phone it is the better alert anyway.
 *
 * Stopping is always safe, and starting twice does not stack two tones.
 */

interface AudioContextLike {
  readonly state: string;
  readonly currentTime: number;
  readonly destination: AudioNode;
  resume(): Promise<void>;
  createOscillator(): OscillatorNode;
  createGain(): GainNode;
}

export interface RingtoneDeps {
  createContext?(): AudioContextLike | null;
  vibrate?(pattern: number[]): void;
  setInterval?(run: () => void, ms: number): unknown;
  clearInterval?(handle: unknown): void;
}

/** One burst of a classic two-tone ring: `frequency` Hz for `lengthSec`, with a short fade so it does not click. */
const BURSTS: Readonly<
  Record<'incoming' | 'outgoing', { cycleMs: number; tones: readonly [number, number, number][] }>
> = {
  // [frequency, offsetSec, lengthSec]
  incoming: {
    cycleMs: 2400,
    tones: [
      [440, 0, 0.35],
      [480, 0, 0.35],
      [440, 0.5, 0.35],
      [480, 0.5, 0.35],
    ],
  },
  // The caller's ringback: softer and slower, so it is not mistaken for an incoming call.
  outgoing: {
    cycleMs: 3000,
    tones: [[425, 0, 1.0]],
  },
};

export function createRingtone(deps: RingtoneDeps = {}): Ringtone & {
  /** Call from a user gesture: unlocks sound, and starts the ringtone if one is waiting on it. */
  primeOnGesture(): void;
} {
  const everyMs = deps.setInterval ?? ((run: () => void, ms: number) => setInterval(run, ms));
  const stopEvery = deps.clearInterval ?? ((handle: unknown) => clearInterval(handle as number));
  const vibrate =
    deps.vibrate ??
    ((pattern: number[]) => (typeof navigator !== 'undefined' ? navigator.vibrate?.(pattern) : undefined));
  const makeContext =
    deps.createContext ??
    ((): AudioContextLike | null => (typeof AudioContext === 'undefined' ? null : new AudioContext()));

  let context: AudioContextLike | null = null;
  let timer: unknown = null;
  let wanted: 'incoming' | 'outgoing' | null = null;

  const ensureContext = (): AudioContextLike | null => {
    context ??= makeContext();
    return context;
  };

  const beep = (mode: 'incoming' | 'outgoing'): void => {
    const ctx = context;
    if (ctx === null || ctx.state !== 'running') return;
    for (const [frequency, offset, length] of BURSTS[mode].tones) {
      const oscillator = ctx.createOscillator();
      const gain = ctx.createGain();
      const at = ctx.currentTime + offset;
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0, at);
      gain.gain.linearRampToValueAtTime(0.08, at + 0.03);
      gain.gain.setValueAtTime(0.08, at + length - 0.05);
      gain.gain.linearRampToValueAtTime(0, at + length);
      oscillator.connect(gain);
      gain.connect(ctx.destination);
      oscillator.start(at);
      oscillator.stop(at + length + 0.02);
    }
  };

  const begin = (mode: 'incoming' | 'outgoing'): void => {
    if (timer !== null) return;
    beep(mode);
    if (mode === 'incoming') vibrate([400, 200, 400]);
    timer = everyMs(() => {
      beep(mode);
      if (mode === 'incoming') vibrate([400, 200, 400]);
    }, BURSTS[mode].cycleMs);
  };

  return {
    async start(mode) {
      wanted = mode;
      const ctx = ensureContext();
      if (ctx === null) return { blocked: true };
      if (ctx.state !== 'running') {
        // Resolves only after a gesture in some engines; a short race keeps a locked page from hanging the call screen.
        await Promise.race([
          ctx.resume().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 150)),
        ]);
      }
      if (wanted !== mode) return { blocked: false }; // stopped (or changed) while we waited
      if (ctx.state !== 'running') {
        if (mode === 'incoming') vibrate([400, 200, 400]);
        return { blocked: true };
      }
      begin(mode);
      return { blocked: false };
    },

    stop() {
      wanted = null;
      if (timer !== null) {
        stopEvery(timer);
        timer = null;
      }
      if (typeof navigator !== 'undefined') navigator.vibrate?.(0);
    },

    primeOnGesture() {
      const ctx = ensureContext();
      if (ctx === null) return;
      void ctx.resume().then(
        () => {
          if (wanted !== null && ctx.state === 'running') begin(wanted);
        },
        () => undefined,
      );
    },
  };
}
