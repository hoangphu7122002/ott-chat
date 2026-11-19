import { describe, expect, it } from 'vitest';
import { PEAK_MAX_VALUE, PEAKS_MAX, PEAKS_MIN, validateAttachment } from '@chat/domain/media.js';
import {
  AUDIO_PEAK_MAX_VALUE,
  AUDIO_PEAKS_MAX,
  AUDIO_PEAKS_MIN,
  MEDIA_LIMITS,
} from '@chat/contract/api/media.js';

const IMAGE_LIMIT = { maxSizeBytes: 10 * 1024 * 1024, allowedContentTypes: ['image/png', 'image/jpeg'] };

describe('validateAttachment', () => {
  it('accepts a text message with a body and no attachment', () => {
    const result = validateAttachment({ value: 'text' }, 'hello', undefined, undefined);
    expect(result.ok).toBe(true);
  });

  it('refuses a text message that carries an attachment', () => {
    const result = validateAttachment(
      { value: 'text' },
      'hello',
      { contentType: 'image/png', sizeBytes: 10 },
      undefined,
    );
    expect(result.ok).toBe(false);
  });

  it('refuses an image message with no attachment', () => {
    const result = validateAttachment({ value: 'image' }, '', undefined, IMAGE_LIMIT);
    expect(result.ok).toBe(false);
  });

  it('refuses an image message that also carries a body', () => {
    const result = validateAttachment(
      { value: 'image' },
      'a caption nobody asked for',
      { contentType: 'image/png', sizeBytes: 10 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });

  it('accepts an image message with an empty body and an attachment within the limit', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: 10 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(true);
  });

  it("refuses a content type not on the kind's allow-list — e.g. a video claiming to be an image", () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'video/mp4', sizeBytes: 10 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });

  it("refuses an attachment over the kind's size limit", () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: IMAGE_LIMIT.maxSizeBytes + 1 },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });

  it('accepts an attachment exactly at the size limit', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: IMAGE_LIMIT.maxSizeBytes },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(true);
  });

  it('refuses when no limit is known for the kind, rather than passing the attachment through', () => {
    const result = validateAttachment(
      { value: 'video' },
      '',
      { contentType: 'video/mp4', sizeBytes: 10 },
      undefined,
    );
    expect(result.ok).toBe(false);
  });
});

describe('validateAttachment — audio (FR-5.14, D-168)', () => {
  const AUDIO_LIMIT = {
    maxSizeBytes: MEDIA_LIMITS.audio.maxSizeBytes,
    allowedContentTypes: MEDIA_LIMITS.audio.allowedContentTypes,
    ...(MEDIA_LIMITS.audio.maxDurationMs === undefined
      ? {}
      : { maxDurationMs: MEDIA_LIMITS.audio.maxDurationMs }),
  };
  const peaks = (n: number, value = 100): number[] => Array.from({ length: n }, () => value);
  const audio = (
    over: Partial<{ contentType: string; sizeBytes: number; durationMs: number; peaks: number[] }> = {},
  ) => ({
    contentType: 'audio/webm',
    sizeBytes: 50_000,
    durationMs: 12_000,
    peaks: peaks(48),
    ...over,
  });
  const check = (attachment: ReturnType<typeof audio> | undefined, body = '') =>
    validateAttachment({ value: 'audio' }, body, attachment, AUDIO_LIMIT);

  it('the domain copies of the waveform bounds equal the contract (they cannot import it)', () => {
    expect([PEAKS_MIN, PEAKS_MAX, PEAK_MAX_VALUE]).toEqual([
      AUDIO_PEAKS_MIN,
      AUDIO_PEAKS_MAX,
      AUDIO_PEAK_MAX_VALUE,
    ]);
  });

  it('accepts a voice message within every limit', () => {
    expect(check(audio()).ok).toBe(true);
  });

  it.each(['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/aac', 'audio/mpeg'])(
    'accepts %s',
    (contentType) => {
      expect(check(audio({ contentType })).ok).toBe(true);
    },
  );

  it.each(['audio/wav', 'video/mp4', 'audio/webm;codecs=opus'])('refuses content type %s', (contentType) => {
    expect(check(audio({ contentType })).ok).toBe(false);
  });

  it('refuses a body, a missing attachment', () => {
    expect(check(audio(), 'caption').ok).toBe(false);
    expect(check(undefined).ok).toBe(false);
  });

  it('size: exactly 10 MB is fine, one byte more is not', () => {
    expect(check(audio({ sizeBytes: 10 * 1024 * 1024 })).ok).toBe(true);
    expect(check(audio({ sizeBytes: 10 * 1024 * 1024 + 1 })).ok).toBe(false);
  });

  it('duration: 1 ms to 300000 ms inclusive; missing, 0, negative, NaN, Infinity and 300001 are refused', () => {
    expect(check(audio({ durationMs: 1 })).ok).toBe(true);
    expect(check(audio({ durationMs: 300_000 })).ok).toBe(true);
    for (const durationMs of [0, -5, Number.NaN, Number.POSITIVE_INFINITY, 300_001]) {
      expect(check(audio({ durationMs })).ok).toBe(false);
    }
    const withoutDuration: Partial<ReturnType<typeof audio>> = audio();
    delete withoutDuration.durationMs;
    expect(check(withoutDuration as ReturnType<typeof audio>).ok).toBe(false);
  });

  it('peaks: 40 and 64 are accepted; 39, 65, none are refused', () => {
    expect(check(audio({ peaks: peaks(40) })).ok).toBe(true);
    expect(check(audio({ peaks: peaks(64) })).ok).toBe(true);
    expect(check(audio({ peaks: peaks(39) })).ok).toBe(false);
    expect(check(audio({ peaks: peaks(65) })).ok).toBe(false);
    const withoutPeaks: Partial<ReturnType<typeof audio>> = audio();
    delete withoutPeaks.peaks;
    expect(check(withoutPeaks as ReturnType<typeof audio>).ok).toBe(false);
  });

  it('peaks: every value must be an integer 0..255', () => {
    expect(check(audio({ peaks: peaks(48, 0) })).ok).toBe(true);
    expect(check(audio({ peaks: peaks(48, 255) })).ok).toBe(true);
    for (const bad of [-1, 256, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(check(audio({ peaks: [...peaks(47), bad] })).ok).toBe(false);
    }
  });

  it('a waveform on any other kind is refused', () => {
    const result = validateAttachment(
      { value: 'image' },
      '',
      { contentType: 'image/png', sizeBytes: 10, peaks: peaks(48) },
      IMAGE_LIMIT,
    );
    expect(result.ok).toBe(false);
  });
});
