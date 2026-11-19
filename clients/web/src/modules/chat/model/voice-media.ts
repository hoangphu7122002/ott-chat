import {
  AUDIO_MAX_DURATION_MS,
  AUDIO_MIN_DURATION_MS,
  AUDIO_PEAKS_MAX,
  AUDIO_PEAKS_MIN,
  AUDIO_PEAK_MAX_VALUE,
} from '@chat/contract/api/media';

/**
 * The numbers and small pure rules of a voice message (FR-5.14, D-166).
 *
 * The recorder, the player and the upload all read these, so "how long", "how
 * many bars" and "which MIME type" each have one answer. The server enforces the
 * same limits (`MEDIA_LIMITS.audio`, `AUDIO_*` in the contract); this file mirrors
 * them so the client refuses before a byte moves, never instead of the server.
 *
 * Pure: no DOM, no clock, no locale.
 */

/** Bars a freshly recorded message carries (inside the contract's 40..64). */
export const VOICE_BAR_COUNT = 48;

/** A take shorter than this is dropped without a word: it was a slip of the thumb. */
export const VOICE_MIN_RECORD_MS = 1000;

/** The recorder stops here (same number the server validates). */
export const VOICE_MAX_RECORD_MS = AUDIO_MAX_DURATION_MS;

/** "10 seconds left" is said at this elapsed time. */
export const VOICE_CAP_WARNING_MS = VOICE_MAX_RECORD_MS - 10_000;

/** One arrow key press on the seek bar. */
export const VOICE_SEEK_STEP_MS = 5000;

/** Speech at 28 kbps is ~3.5 KB/s: a minute is ~210 KB, the whole 5 minutes ~1 MB. */
export const VOICE_AUDIO_BITS_PER_SECOND = 28_000;

/** The playback speeds, in the order the chip cycles through them. */
export const VOICE_SPEEDS = [1, 1.5, 2] as const;
export type VoiceSpeed = (typeof VOICE_SPEEDS)[number];

/** The speed after `current` (wraps; an unknown value starts the cycle over at 1x). */
export function nextSpeed(current: number): VoiceSpeed {
  const index = VOICE_SPEEDS.findIndex((speed) => speed === current);
  return VOICE_SPEEDS[(index + 1) % VOICE_SPEEDS.length] ?? 1;
}

/** `1x`, `1.5x`, `2x` — digits and a unit symbol, the same in both languages. */
export const speedLabel = (speed: number): string => `${speed}x`;

const finiteOrZero = (value: number): number => (Number.isFinite(value) ? value : 0);

/**
 * `m:ss`, the way a voice bubble reads time. Seconds are **floored**, not
 * rounded: 59.9 s is `0:59`, so the clock never shows a second that has not
 * finished. Anything that is not a finite, non-negative number (a webm file
 * reports `Infinity`) reads `0:00` rather than `NaN:NaN`.
 */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.floor(Math.max(0, finiteOrZero(ms)) / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

/** `value` held inside `[0, durationMs]`; NaN is the start, an unknown (non-finite) length is no upper bound. */
export function clampMs(value: number, durationMs: number): number {
  if (Number.isNaN(value)) return 0;
  const upper = Number.isFinite(durationMs) ? Math.max(0, durationMs) : Number.POSITIVE_INFINITY;
  return Math.min(Math.max(0, value), upper);
}

/** `position` as a 0..1 fraction of the message; 0 when the length is not known. */
export function progressFraction(positionMs: number, durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return clampMs(positionMs, durationMs) / durationMs;
}

/** The position a pointer at `fraction` of the bar's width means. */
export function seekFromFraction(fraction: number, durationMs: number): number {
  if (!Number.isFinite(fraction) || !Number.isFinite(durationMs) || durationMs <= 0) return 0;
  return clampMs(Math.min(1, Math.max(0, fraction)) * durationMs, durationMs);
}

/** One arrow key: `direction` is -1 (back) or 1 (forward); the result stays inside the message. */
export function stepSeek(
  positionMs: number,
  direction: -1 | 1,
  durationMs: number,
  stepMs: number = VOICE_SEEK_STEP_MS,
): number {
  return clampMs(finiteOrZero(positionMs) + direction * stepMs, durationMs);
}

/** What is left to play: the number a playing bubble shows. Never negative. */
export function remainingMs(positionMs: number, durationMs: number): number {
  if (!Number.isFinite(durationMs)) return 0;
  return Math.max(0, durationMs - clampMs(positionMs, durationMs));
}

const clampBars = (bars: number): number =>
  Math.min(AUDIO_PEAKS_MAX, Math.max(AUDIO_PEAKS_MIN, Math.round(finiteOrZero(bars))));

/** One bar's level: a 0..1 sample from the recorder, as a contract peak (an integer 0..255). */
const quantise = (level: number): number =>
  Math.min(AUDIO_PEAK_MAX_VALUE, Math.max(0, Math.round(finiteOrZero(level) * AUDIO_PEAK_MAX_VALUE)));

/**
 * Any number of live level samples (0..1 each, taken while recording) down to
 * `bars` contract peaks. **Max of each bucket**, not the mean: a mean flattens a
 * syllable into the silence around it, while a max keeps the shape the eye
 * expects of a voice.
 *
 * Total on purpose: no samples is `bars` zeros (a valid, silent message), one
 * sample is stretched across every bar, fewer samples than bars repeat rather
 * than leave a gap, and NaN/Infinity/out-of-range samples are clamped. The
 * result always has between 40 and 64 integers in 0..255, whatever came in.
 */
export function downsamplePeaks(levels: readonly number[], bars: number = VOICE_BAR_COUNT): number[] {
  const count = clampBars(bars);
  const total = levels.length;
  if (total === 0) return new Array<number>(count).fill(0);

  const peaks: number[] = [];
  for (let bar = 0; bar < count; bar += 1) {
    const from = Math.min(total - 1, Math.floor((bar * total) / count));
    const to = Math.max(from + 1, Math.floor(((bar + 1) * total) / count));
    let top = 0;
    for (let index = from; index < Math.min(to, total); index += 1) {
      const level = levels[index] ?? 0;
      if (Number.isFinite(level) && level > top) top = level;
    }
    peaks.push(quantise(top));
  }
  return peaks;
}

/** A stored peak list, trusted only if every entry is an integer 0..255 and there are 40..64 of them. */
export function isValidPeaks(peaks: readonly number[]): boolean {
  return (
    peaks.length >= AUDIO_PEAKS_MIN &&
    peaks.length <= AUDIO_PEAKS_MAX &&
    peaks.every((peak) => Number.isInteger(peak) && peak >= 0 && peak <= AUDIO_PEAK_MAX_VALUE)
  );
}

/** The grey bars drawn when a message has no (valid) peaks: an old client's, or a damaged one. */
export const FLAT_BAR_LEVEL = 0.35;

/**
 * `count` bar heights, each a 0..1 fraction of the full height, for drawing.
 * With no usable peaks every bar is the same height — flat, never invisible.
 * With peaks, they are resampled (max of bucket) when the bubble wants a
 * different count than the message carries.
 */
export function displayBars(peaks: readonly number[] | undefined, count: number): number[] {
  const wanted = Math.max(1, Math.round(finiteOrZero(count)));
  const usable = peaks === undefined ? [] : peaks.filter((peak) => Number.isFinite(peak));
  if (usable.length === 0) return new Array<number>(wanted).fill(FLAT_BAR_LEVEL);

  const bars: number[] = [];
  for (let bar = 0; bar < wanted; bar += 1) {
    const from = Math.min(usable.length - 1, Math.floor((bar * usable.length) / wanted));
    const to = Math.max(from + 1, Math.floor(((bar + 1) * usable.length) / wanted));
    let top = 0;
    for (let index = from; index < Math.min(to, usable.length); index += 1) {
      top = Math.max(top, usable[index] ?? 0);
    }
    bars.push(Math.min(1, Math.max(0, top / AUDIO_PEAK_MAX_VALUE)));
  }
  return bars;
}

export type VoiceMediaProblem = 'duration' | 'peaks';

/**
 * The server's rules for a voice message's own numbers, mirrored. `durationMs`
 * is the recorder's own count, rounded to a whole millisecond.
 */
export function validateVoiceMedia(
  durationMs: number,
  peaks: readonly number[],
): { readonly ok: true } | { readonly ok: false; readonly problem: VoiceMediaProblem } {
  const rounded = Math.round(durationMs);
  if (!Number.isFinite(rounded) || rounded < AUDIO_MIN_DURATION_MS || rounded > AUDIO_MAX_DURATION_MS) {
    return { ok: false, problem: 'duration' };
  }
  if (!isValidPeaks(peaks)) return { ok: false, problem: 'peaks' };
  return { ok: true };
}

/**
 * `audio/webm;codecs=opus` → `audio/webm`. MediaRecorder reports the parameter,
 * but the presign pins `Content-Type` as an exact form field and the server's
 * allow-list holds bare types, so the parameter is dropped before the upload URL
 * is requested and before the POST.
 */
export function stripMimeParams(contentType: string): string {
  return (contentType.split(';')[0] ?? '').trim().toLowerCase();
}

/** The recorder's preferred containers, best first. */
const RECORDER_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/mp4'] as const;

/**
 * The first container this browser's `MediaRecorder` claims it can write, or
 * `undefined` when it claims neither (the mic button then says "not supported
 * here" instead of recording something unplayable). `isTypeSupported` is only a
 * hint — the real type is read back from the finished recording — and it may
 * throw in odd embedded browsers, which counts as "no".
 */
export function pickRecorderMime(isTypeSupported: (mime: string) => boolean): string | undefined {
  return RECORDER_MIME_CANDIDATES.find((candidate) => {
    try {
      return isTypeSupported(candidate);
    } catch {
      return false;
    }
  });
}

const EXTENSIONS: Readonly<Record<string, string>> = {
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/mpeg': 'mp3',
};

/** The filename a recording is uploaded under; only its extension matters to anyone. */
export function voiceFilename(contentType: string): string {
  return `voice-message.${EXTENSIONS[stripMimeParams(contentType)] ?? 'webm'}`;
}
