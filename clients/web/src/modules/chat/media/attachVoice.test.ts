import { describe, expect, it, vi } from 'vitest';
import type { MediaUploadUrlRequest, MediaUploadUrlResponse } from '@chat/contract/api/media';
import type { ApiResult } from '@web/api';
import { uploadVoice } from './attachVoice';
import { UploadError } from './upload';

const PEAKS = new Array<number>(48).fill(100);

function setup(over: { uploadError?: Error; urlError?: boolean } = {}) {
  const requests: MediaUploadUrlRequest[] = [];
  const getMediaUploadUrl = vi.fn(
    (_conversationId: string, request: MediaUploadUrlRequest): Promise<ApiResult<MediaUploadUrlResponse>> => {
      requests.push(request);
      if (over.urlError) {
        return Promise.resolve({
          ok: false,
          error: { code: 'FORBIDDEN', message: 'no', status: 403 } as never,
        });
      }
      return Promise.resolve({
        ok: true,
        value: {
          url: 'https://s3.test',
          fields: { key: 'uploads/u/1', 'Content-Type': request.contentType },
          key: 'uploads/u/1',
        },
      });
    },
  );
  const uploaded: { target: MediaUploadUrlResponse; file: Blob; filename: string }[] = [];
  const upload = vi.fn((target: MediaUploadUrlResponse, file: Blob, filename: string) => {
    uploaded.push({ target, file, filename });
    return over.uploadError ? Promise.reject(over.uploadError) : Promise.resolve();
  });
  return {
    requests,
    uploaded,
    getMediaUploadUrl,
    call: (blob: Blob, durationMs = 4200, peaks: readonly number[] = PEAKS) =>
      uploadVoice({ getMediaUploadUrl }, 'c1', blob, { durationMs, peaks }, undefined, {
        upload,
        capturePoster: vi.fn(),
      }),
  };
}

describe('uploadVoice', () => {
  it('strips the codecs parameter from the upload-URL request AND from the POST (the presign pins Content-Type exactly)', async () => {
    const s = setup();
    const blob = new Blob(['x'.repeat(50)], { type: 'audio/webm;codecs=opus' });
    const result = await s.call(blob);

    expect(result.ok).toBe(true);
    expect(s.requests[0]?.contentType).toBe('audio/webm');
    expect(s.uploaded[0]?.file.type).toBe('audio/webm');
    expect(s.uploaded[0]?.target.fields['Content-Type']).toBe('audio/webm');
  });

  it('sends the length with the upload-URL request, and names the file by its container', async () => {
    const s = setup();
    await s.call(new Blob(['x'], { type: 'audio/mp4' }), 61_000);
    expect(s.requests[0]).toMatchObject({
      contentType: 'audio/mp4',
      durationMs: 61_000,
      filename: 'voice-message.m4a',
      sizeBytes: 1,
    });
  });

  it("returns the media block: key from the server, size, and the recorder's own duration and peaks", async () => {
    const s = setup();
    const result = await s.call(new Blob(['x'.repeat(50)], { type: 'audio/webm;codecs=opus' }), 4200.4);
    expect(result).toEqual({
      ok: true,
      media: {
        key: 'uploads/u/1',
        contentType: 'audio/webm',
        sizeBytes: 50,
        filename: 'voice-message.webm',
        durationMs: 4200,
        peaks: PEAKS,
      },
    });
  });

  it('refuses a take the server would refuse, before any request', async () => {
    const s = setup();
    const blob = new Blob(['x'], { type: 'audio/webm' });
    for (const [duration, peaks] of [
      [0, PEAKS],
      [300_001, PEAKS],
      [5000, PEAKS.slice(0, 10)],
      [5000, new Array<number>(48).fill(300)],
    ] as const) {
      expect(await s.call(blob, duration, peaks)).toEqual({
        ok: false,
        failure: { key: 'voice.error.invalid' },
      });
    }
    expect(await s.call(new Blob(['x'], { type: '' }))).toEqual({
      ok: false,
      failure: { key: 'voice.error.invalid' },
    });
    expect(s.getMediaUploadUrl).not.toHaveBeenCalled();
  });

  it('refuses a recording of a type the server does not store', async () => {
    const s = setup();
    expect(await s.call(new Blob(['x'], { type: 'audio/wav' }))).toEqual({
      ok: false,
      failure: { key: 'voice.error.invalid' },
    });
    expect(s.getMediaUploadUrl).not.toHaveBeenCalled();
  });

  it('a failed upload is a failure the controller can show, and the blob is untouched', async () => {
    const s = setup({ uploadError: new UploadError(0, 'network error during upload') });
    const blob = new Blob(['x'.repeat(50)], { type: 'audio/webm;codecs=opus' });
    expect(await s.call(blob)).toEqual({ ok: false, failure: { key: 'attach.uploadFailed' } });
    expect(blob.size).toBe(50);
    expect(blob.type).toBe('audio/webm;codecs=opus');
  });

  it('asks for a fresh URL once when the presign expired mid-upload, and succeeds', async () => {
    const s = setup();
    let first = true;
    const upload = vi.fn(() => {
      if (first) {
        first = false;
        return Promise.reject(new UploadError(403));
      }
      return Promise.resolve();
    });
    const result = await uploadVoice(
      { getMediaUploadUrl: s.getMediaUploadUrl },
      'c1',
      new Blob(['x'], { type: 'audio/webm' }),
      { durationMs: 2000, peaks: PEAKS },
      undefined,
      { upload, capturePoster: vi.fn() },
    );
    expect(result.ok).toBe(true);
    expect(s.getMediaUploadUrl).toHaveBeenCalledTimes(2);
  });

  it("a refused upload URL is the server's own words", async () => {
    const s = setup({ urlError: true });
    const result = await s.call(new Blob(['x'], { type: 'audio/webm' }));
    expect(result.ok).toBe(false);
  });
});
