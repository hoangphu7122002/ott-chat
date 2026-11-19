import { describe, expect, it } from 'vitest';
import {
  VOICE_BAR_COUNT,
  VOICE_CAP_WARNING_MS,
  VOICE_MAX_RECORD_MS,
  clampMs,
  displayBars,
  downsamplePeaks,
  formatDuration,
  isValidPeaks,
  nextSpeed,
  pickRecorderMime,
  progressFraction,
  remainingMs,
  seekFromFraction,
  speedLabel,
  stepSeek,
  stripMimeParams,
  validateVoiceMedia,
  voiceFilename,
} from './voice-media';

describe('formatDuration', () => {
  it('reads m:ss, flooring the seconds', () => {
    expect(formatDuration(0)).toBe('0:00');
    expect(formatDuration(999)).toBe('0:00');
    expect(formatDuration(1000)).toBe('0:01');
    expect(formatDuration(59_999)).toBe('0:59');
    expect(formatDuration(60_000)).toBe('1:00');
    expect(formatDuration(34_000)).toBe('0:34');
    expect(formatDuration(300_000)).toBe('5:00');
  });

  it('never prints NaN for a duration it cannot trust (webm reports Infinity)', () => {
    expect(formatDuration(Number.POSITIVE_INFINITY)).toBe('0:00');
    expect(formatDuration(Number.NaN)).toBe('0:00');
    expect(formatDuration(-5000)).toBe('0:00');
  });
});

describe('the cap constants', () => {
  it('warns 10 s before 5 minutes', () => {
    expect(VOICE_MAX_RECORD_MS).toBe(300_000);
    expect(VOICE_CAP_WARNING_MS).toBe(290_000);
  });
});

describe('downsamplePeaks', () => {
  it('gives the requested number of integers 0..255 from any number of samples', () => {
    for (const total of [0, 1, 2, 47, 48, 49, 500, 4000]) {
      const levels = Array.from({ length: total }, (_, index) => (index % 10) / 10);
      const peaks = downsamplePeaks(levels);
      expect(peaks).toHaveLength(VOICE_BAR_COUNT);
      expect(isValidPeaks(peaks)).toBe(true);
    }
  });

  it('is silent, not empty, for no samples', () => {
    expect(downsamplePeaks([])).toEqual(new Array(48).fill(0));
  });

  it('stretches one sample across every bar', () => {
    expect(downsamplePeaks([0.5])).toEqual(new Array(48).fill(128));
  });

  it('takes the MAX of each bucket, not the mean', () => {
    // 96 samples into 48 bars: two per bar, one spike and one silence.
    const levels = Array.from({ length: 96 }, (_, index) => (index % 2 === 0 ? 1 : 0));
    expect(downsamplePeaks(levels)).toEqual(new Array(48).fill(255));
  });

  it('keeps the position of a single loud moment', () => {
    const levels = new Array<number>(480).fill(0);
    levels[240] = 1; // dead centre
    const peaks = downsamplePeaks(levels);
    expect(peaks[24]).toBe(255);
    expect(peaks.filter((peak) => peak > 0)).toHaveLength(1);
  });

  it('clamps NaN, Infinity and out-of-range samples', () => {
    const peaks = downsamplePeaks([Number.NaN, Number.POSITIVE_INFINITY, -3, 7, 0.25], 45);
    expect(isValidPeaks(peaks)).toBe(true);
    expect(Math.max(...peaks)).toBe(255);
    expect(Math.min(...peaks)).toBe(0);
  });

  it('keeps the bar count inside the contract whatever is asked for', () => {
    expect(downsamplePeaks([0.5, 0.5], 3)).toHaveLength(40);
    expect(downsamplePeaks([0.5, 0.5], 1000)).toHaveLength(64);
    expect(downsamplePeaks([0.5, 0.5], Number.NaN)).toHaveLength(40);
  });
});

describe('displayBars', () => {
  it('is flat, never empty, with no peaks', () => {
    const bars = displayBars(undefined, 40);
    expect(bars).toHaveLength(40);
    expect(new Set(bars).size).toBe(1);
    expect(bars[0]).toBeGreaterThan(0);
    expect(displayBars([], 10)).toHaveLength(10);
  });

  it('scales peaks to 0..1 and resamples to the wanted count', () => {
    const peaks = Array.from({ length: 48 }, (_, index) => (index === 10 ? 255 : 0));
    const bars = displayBars(peaks, 24);
    expect(bars).toHaveLength(24);
    expect(Math.max(...bars)).toBe(1);
    expect(displayBars(peaks, 48)).toEqual(peaks.map((peak) => peak / 255));
  });

  it('survives garbage entries', () => {
    expect(displayBars([Number.NaN, 300, -10], 3).every((bar) => bar >= 0 && bar <= 1)).toBe(true);
  });
});

describe('isValidPeaks / validateVoiceMedia (the server rules, mirrored)', () => {
  const peaks = (length: number, value = 10): number[] => new Array<number>(length).fill(value);

  it('accepts 40..64 integers 0..255', () => {
    expect(isValidPeaks(peaks(40))).toBe(true);
    expect(isValidPeaks(peaks(64))).toBe(true);
    expect(isValidPeaks(peaks(39))).toBe(false);
    expect(isValidPeaks(peaks(65))).toBe(false);
    expect(isValidPeaks(peaks(48, 256))).toBe(false);
    expect(isValidPeaks(peaks(48, -1))).toBe(false);
    expect(isValidPeaks(peaks(48, 1.5))).toBe(false);
  });

  it('accepts a duration of 1 ms to 300000 ms and nothing else', () => {
    expect(validateVoiceMedia(1, peaks(48)).ok).toBe(true);
    expect(validateVoiceMedia(300_000, peaks(48)).ok).toBe(true);
    expect(validateVoiceMedia(0, peaks(48))).toEqual({ ok: false, problem: 'duration' });
    expect(validateVoiceMedia(300_001, peaks(48))).toEqual({ ok: false, problem: 'duration' });
    expect(validateVoiceMedia(Number.POSITIVE_INFINITY, peaks(48))).toEqual({
      ok: false,
      problem: 'duration',
    });
    expect(validateVoiceMedia(Number.NaN, peaks(48))).toEqual({ ok: false, problem: 'duration' });
    expect(validateVoiceMedia(5000, peaks(10))).toEqual({ ok: false, problem: 'peaks' });
  });
});

describe('seek and step helpers', () => {
  it('clamps to the message', () => {
    expect(clampMs(-1, 34_000)).toBe(0);
    expect(clampMs(40_000, 34_000)).toBe(34_000);
    expect(clampMs(Number.NaN, 34_000)).toBe(0);
    expect(clampMs(12_000, 34_000)).toBe(12_000);
  });

  it('arrow keys move 5 s and stop at both ends', () => {
    expect(stepSeek(10_000, 1, 34_000)).toBe(15_000);
    expect(stepSeek(10_000, -1, 34_000)).toBe(5000);
    expect(stepSeek(2000, -1, 34_000)).toBe(0);
    expect(stepSeek(32_000, 1, 34_000)).toBe(34_000);
  });

  it('maps a pointer fraction to a position, clamped', () => {
    expect(seekFromFraction(0.5, 34_000)).toBe(17_000);
    expect(seekFromFraction(-2, 34_000)).toBe(0);
    expect(seekFromFraction(2, 34_000)).toBe(34_000);
    expect(seekFromFraction(Number.NaN, 34_000)).toBe(0);
    expect(seekFromFraction(0.5, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('reports progress and remaining time without going negative', () => {
    expect(progressFraction(17_000, 34_000)).toBe(0.5);
    expect(progressFraction(50_000, 34_000)).toBe(1);
    expect(progressFraction(1000, 0)).toBe(0);
    expect(remainingMs(12_000, 34_000)).toBe(22_000);
    expect(remainingMs(40_000, 34_000)).toBe(0);
    expect(remainingMs(0, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('playback speed', () => {
  it('cycles 1x, 1.5x, 2x, then back to 1x', () => {
    expect(nextSpeed(1)).toBe(1.5);
    expect(nextSpeed(1.5)).toBe(2);
    expect(nextSpeed(2)).toBe(1);
    expect(nextSpeed(3)).toBe(1);
    expect(speedLabel(1.5)).toBe('1.5x');
  });
});

describe('recorder mime', () => {
  it('prefers webm/opus, then mp4, else nothing', () => {
    expect(pickRecorderMime(() => true)).toBe('audio/webm;codecs=opus');
    expect(pickRecorderMime((mime) => mime === 'audio/mp4')).toBe('audio/mp4');
    expect(pickRecorderMime(() => false)).toBeUndefined();
  });

  it('treats a throwing isTypeSupported as "no"', () => {
    expect(
      pickRecorderMime((mime) => {
        if (mime.startsWith('audio/webm')) throw new Error('boom');
        return true;
      }),
    ).toBe('audio/mp4');
  });

  it('strips the codecs parameter and lowercases', () => {
    expect(stripMimeParams('audio/webm;codecs=opus')).toBe('audio/webm');
    expect(stripMimeParams('audio/webm; codecs=opus')).toBe('audio/webm');
    expect(stripMimeParams('Audio/MP4')).toBe('audio/mp4');
    expect(stripMimeParams('')).toBe('');
  });

  it('names the upload by container', () => {
    expect(voiceFilename('audio/webm;codecs=opus')).toBe('voice-message.webm');
    expect(voiceFilename('audio/mp4')).toBe('voice-message.m4a');
    expect(voiceFilename('')).toBe('voice-message.webm');
  });
});
