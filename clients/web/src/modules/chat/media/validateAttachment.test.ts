// This file imports @chat/contract/api/media as a VALUE (not `import type`), so
// unlike chatService.mock.test.ts it needs the tsconfig-paths plugin resolved —
// a bare `vitest run` fails with "Failed to load url @chat/contract/api/media".
// No committed vitest config both resolves that alias AND includes this path
// (clients/web/vitest.config.ts has the plugin but `include` stops at
// clients/web/tests/**; vitest.unit.config.ts at the root has neither) — that
// gap is issue #24, same one chatService.mock.test.ts already flags. Run it by
// hand with a throwaway config that adds tsconfig-paths and includes this glob;
// `make ci` does not reach this file, same as every other test under
// modules/chat.
import { describe, expect, it } from 'vitest';
import { ACCEPTED_CONTENT_TYPES, isVoiceOnlyType, validateAttachment } from './validateAttachment';

describe('validateAttachment', () => {
  it('accepts an image under the 10 MB limit (FR-5.2)', () => {
    const result = validateAttachment({ type: 'image/png', size: 1024 });
    expect(result).toEqual({ ok: true, kind: 'image' });
  });

  it('rejects an image over the 10 MB limit', () => {
    const result = validateAttachment({ type: 'image/png', size: 10 * 1024 * 1024 + 1 });
    expect(result).toEqual({
      ok: false,
      error: { reason: 'too-large', kind: 'image', maxSizeBytes: 10 * 1024 * 1024 },
    });
  });

  it('accepts an mp4 video under the 25 MB limit (FR-5.3)', () => {
    const result = validateAttachment({ type: 'video/mp4', size: 25 * 1024 * 1024 - 1 });
    expect(result).toEqual({ ok: true, kind: 'video' });
  });

  it('rejects a video content type that is not mp4 — no transcoding exists to fix it later (D-51)', () => {
    const result = validateAttachment({ type: 'video/quicktime', size: 1024 });
    expect(result).toEqual({ ok: false, error: { reason: 'unsupported-type' } });
  });

  it('accepts a PDF under the 25 MB limit (FR-5.4)', () => {
    const result = validateAttachment({ type: 'application/pdf', size: 1024 });
    expect(result).toEqual({ ok: true, kind: 'document' });
  });

  it('rejects a document over the 25 MB limit', () => {
    const result = validateAttachment({ type: 'application/pdf', size: 25 * 1024 * 1024 + 1 });
    expect(result).toEqual({
      ok: false,
      error: { reason: 'too-large', kind: 'document', maxSizeBytes: 25 * 1024 * 1024 },
    });
  });

  it('rejects a content type in none of the three lists, without inventing a kind for it', () => {
    const result = validateAttachment({ type: 'application/msword', size: 1024 });
    expect(result).toEqual({ ok: false, error: { reason: 'unsupported-type' } });
  });

  it('reads the limit from MEDIA_LIMITS rather than a duplicated constant — a limit change here follows for free', () => {
    // A doc exactly at the boundary is accepted; one byte over is not. If this
    // module hard-coded its own numbers instead of reading @chat/contract/api/media,
    // these two would still pass while silently disagreeing with #43 and #44.
    const atLimit = validateAttachment({ type: 'application/pdf', size: 25 * 1024 * 1024 });
    const overLimit = validateAttachment({ type: 'application/pdf', size: 25 * 1024 * 1024 + 1 });
    expect(atLimit.ok).toBe(true);
    expect(overLimit.ok).toBe(false);
  });
});

describe('voice messages (FR-5.14) through the same limits', () => {
  it('accepts a recording of an allowed bare type under 10 MB, as audio', () => {
    expect(validateAttachment({ type: 'audio/webm', size: 200_000 })).toEqual({ ok: true, kind: 'audio' });
    expect(validateAttachment({ type: 'audio/mp4', size: 10 * 1024 * 1024 })).toEqual({
      ok: true,
      kind: 'audio',
    });
  });

  it('rejects a recording over 10 MB', () => {
    expect(validateAttachment({ type: 'audio/webm', size: 10 * 1024 * 1024 + 1 })).toEqual({
      ok: false,
      error: { reason: 'too-large', kind: 'audio', maxSizeBytes: 10 * 1024 * 1024 },
    });
  });

  it('does NOT accept the type with its codecs parameter: the caller must strip it first', () => {
    expect(validateAttachment({ type: 'audio/webm;codecs=opus', size: 1000 })).toEqual({
      ok: false,
      error: { reason: 'unsupported-type' },
    });
  });

  it('keeps audio out of the file picker, and flags it as voice-only', () => {
    expect(ACCEPTED_CONTENT_TYPES.some((type) => type.startsWith('audio/'))).toBe(false);
    expect(ACCEPTED_CONTENT_TYPES).toContain('image/png');
    expect(isVoiceOnlyType('audio/webm')).toBe(true);
    expect(isVoiceOnlyType('image/png')).toBe(false);
  });
});
