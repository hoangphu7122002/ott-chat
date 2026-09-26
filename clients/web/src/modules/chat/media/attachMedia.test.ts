// attachMedia.ts imports validateAttachment.ts, which needs @chat/contract/api/media
// resolved at runtime (a VALUE import, not `import type`) — so, transitively,
// this test needs the same alias resolution validateAttachment.test.ts does.
// No committed config both resolves it and includes this path (issue #24) —
// run it by hand with a throwaway config (tsconfig-paths + an `include`
// covering this glob), same as every other test under modules/chat.
import { describe, expect, it, vi } from 'vitest';
import type { MediaUploadUrlResponse } from '@chat/contract/api/media';
import type { ApiResult } from '@web/api';
import { UploadError } from './upload';
import { attachMedia } from './attachMedia';

const CONVERSATION_ID = 'conv-1';

function fakeChatService(responses: ReadonlyArray<ApiResult<MediaUploadUrlResponse>>): {
  getMediaUploadUrl: (...args: unknown[]) => Promise<ApiResult<MediaUploadUrlResponse>>;
} {
  const queue = [...responses];
  return {
    getMediaUploadUrl: vi.fn(async () => {
      const next = queue.shift();
      if (!next) throw new Error('test setup: ran out of queued getMediaUploadUrl responses');
      return next;
    }),
  };
}

function uploadUrlOk(key: string): ApiResult<MediaUploadUrlResponse> {
  return { ok: true, value: { url: `mock://upload/${key}`, fields: { key }, key } };
}

const IMAGE_FILE = new File(['bytes'], 'photo.png', { type: 'image/png' });
const VIDEO_FILE = new File(['bytes'], 'clip.mp4', { type: 'video/mp4' });

describe('attachMedia', () => {
  it('rejects before asking for an upload URL when validation fails — no byte moves', async () => {
    const chatService = fakeChatService([]);
    const badFile = new File(['x'], 'doc.docx', { type: 'application/msword' });

    const result = await attachMedia(chatService, CONVERSATION_ID, badFile);

    expect(result).toEqual({ ok: false, error: { step: 'validate', error: { reason: 'unsupported-type' } } });
    expect(chatService.getMediaUploadUrl).not.toHaveBeenCalled();
  });

  it('uploads an image in one leg and returns a MediaDto with no posterKey', async () => {
    const chatService = fakeChatService([uploadUrlOk('uploads/me/image-1')]);
    const upload = vi.fn().mockResolvedValue(undefined);
    const capturePoster = vi.fn();

    const result = await attachMedia(chatService, CONVERSATION_ID, IMAGE_FILE, undefined, {
      upload,
      capturePoster,
    });

    expect(result).toEqual({
      ok: true,
      kind: 'image',
      media: {
        key: 'uploads/me/image-1',
        contentType: 'image/png',
        sizeBytes: IMAGE_FILE.size,
        filename: 'photo.png',
      },
    });
    expect(capturePoster).not.toHaveBeenCalled();
    expect(upload).toHaveBeenCalledTimes(1);
  });

  it('forwards upload progress for the main file', async () => {
    const chatService = fakeChatService([uploadUrlOk('uploads/me/image-1')]);
    const upload = vi.fn(
      async (
        _target: MediaUploadUrlResponse,
        _blob: Blob,
        _name: string,
        onProgress?: (progress: { loadedBytes: number; totalBytes: number }) => void,
      ) => {
        onProgress?.({ loadedBytes: 5, totalBytes: 5 });
      },
    );
    const onProgress = vi.fn();

    await attachMedia(chatService, CONVERSATION_ID, IMAGE_FILE, onProgress, {
      upload,
      capturePoster: vi.fn(),
    });

    expect(onProgress).toHaveBeenCalledWith({ loadedBytes: 5, totalBytes: 5 });
  });

  it('for a video: captures the poster first, uploads poster then file, and carries both keys plus duration', async () => {
    const chatService = fakeChatService([
      uploadUrlOk('uploads/me/poster-1'),
      uploadUrlOk('uploads/me/video-1'),
    ]);
    const uploadCalls: string[] = [];
    const upload = vi.fn(async (target: MediaUploadUrlResponse) => {
      uploadCalls.push(target.key);
    });
    const capturePoster = vi.fn().mockResolvedValue({ blob: new Blob(['jpeg']), durationMs: 12_000 });

    const result = await attachMedia(chatService, CONVERSATION_ID, VIDEO_FILE, undefined, {
      upload,
      capturePoster,
    });

    expect(capturePoster).toHaveBeenCalledWith(VIDEO_FILE, 1);
    // Poster uploads before the (larger, slower) video file.
    expect(uploadCalls).toEqual(['uploads/me/poster-1', 'uploads/me/video-1']);
    expect(result).toEqual({
      ok: true,
      kind: 'video',
      media: {
        key: 'uploads/me/video-1',
        contentType: 'video/mp4',
        sizeBytes: VIDEO_FILE.size,
        filename: 'clip.mp4',
        durationMs: 12_000,
        posterKey: 'uploads/me/poster-1',
      },
    });
  });

  it('a poster capture failure stops before any upload URL is requested', async () => {
    const chatService = fakeChatService([
      uploadUrlOk('uploads/me/poster-1'),
      uploadUrlOk('uploads/me/video-1'),
    ]);
    const capturePoster = vi.fn().mockRejectedValue(new Error('no frame'));

    const result = await attachMedia(chatService, CONVERSATION_ID, VIDEO_FILE, undefined, {
      upload: vi.fn(),
      capturePoster,
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.step).toBe('poster');
    expect(chatService.getMediaUploadUrl).not.toHaveBeenCalled();
  });

  it('an upload-url failure surfaces as step "upload-url", not swallowed', async () => {
    const chatService = fakeChatService([{ ok: false, error: { code: 'NETWORK', message: 'offline' } }]);

    const result = await attachMedia(chatService, CONVERSATION_ID, IMAGE_FILE, undefined, {
      upload: vi.fn(),
      capturePoster: vi.fn(),
    });

    expect(result).toEqual({
      ok: false,
      error: { step: 'upload-url', error: { code: 'NETWORK', message: 'offline' } },
    });
  });

  it('a non-expired upload failure is not retried — one getMediaUploadUrl call, then fail', async () => {
    const chatService = fakeChatService([uploadUrlOk('uploads/me/image-1')]);
    const upload = vi.fn().mockRejectedValue(new UploadError(500));

    const result = await attachMedia(chatService, CONVERSATION_ID, IMAGE_FILE, undefined, {
      upload,
      capturePoster: vi.fn(),
    });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error).toEqual({ step: 'upload', error: expect.any(UploadError) });
    expect(chatService.getMediaUploadUrl).toHaveBeenCalledTimes(1);
  });

  it('a 403 (expired presign) is retried once, with a freshly-asked-for URL — NFR-8', async () => {
    const chatService = fakeChatService([uploadUrlOk('uploads/me/first'), uploadUrlOk('uploads/me/second')]);
    const upload = vi.fn().mockRejectedValueOnce(new UploadError(403)).mockResolvedValueOnce(undefined);

    const result = await attachMedia(chatService, CONVERSATION_ID, IMAGE_FILE, undefined, {
      upload,
      capturePoster: vi.fn(),
    });

    expect(chatService.getMediaUploadUrl).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      ok: true,
      kind: 'image',
      media: {
        key: 'uploads/me/second',
        contentType: 'image/png',
        sizeBytes: IMAGE_FILE.size,
        filename: 'photo.png',
      },
    });
  });

  it('a second expiry in a row is a real failure, not retried forever', async () => {
    const chatService = fakeChatService([uploadUrlOk('uploads/me/first'), uploadUrlOk('uploads/me/second')]);
    const upload = vi.fn().mockRejectedValue(new UploadError(403));

    const result = await attachMedia(chatService, CONVERSATION_ID, IMAGE_FILE, undefined, {
      upload,
      capturePoster: vi.fn(),
    });

    expect(chatService.getMediaUploadUrl).toHaveBeenCalledTimes(2);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(result.ok).toBe(false);
  });
});
