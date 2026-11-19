import { describe, expect, it, vi } from 'vitest';
import { AVATAR_MAX_BYTES } from '@chat/contract/api/avatar';
import { COVER_MAX_BYTES } from '@identity/contract/api/profile';
import type { AvatarImageDeps, AvatarTarget, CoverTarget, CropCanvas } from './avatarImage';
import {
  AVATAR_INPUT_MAX_BYTES,
  OUTPUT_SOURCE_MAX_EDGE_PX,
  checkAvatarBytes,
  checkAvatarInput,
  renderAvatar,
  renderCrop,
  submitAvatar,
  submitCover,
  uploadFailure,
} from './avatarImage';
import { COVER_CROP, fillView, fitView, zoomTo } from './cropModel';
import type { DrawTransform, Size } from './cropModel';

describe('checkAvatarInput — the type allow-list and the input cap', () => {
  it.each(['image/jpeg', 'image/png', 'image/webp', 'image/gif'])('accepts %s', (type) => {
    expect(checkAvatarInput({ type, size: 1000 }).ok).toBe(true);
  });

  it.each(['image/heic', 'image/svg+xml', 'application/pdf', 'video/mp4', ''])('refuses %j', (type) => {
    expect(checkAvatarInput({ type, size: 1000 })).toEqual({ ok: false, failure: 'wrongType' });
  });

  it('refuses a file too large to decode safely', () => {
    expect(checkAvatarInput({ type: 'image/png', size: AVATAR_INPUT_MAX_BYTES + 1 })).toEqual({
      ok: false,
      failure: 'inputTooLarge',
    });
  });
});

describe('checkAvatarBytes — the server cap, before a byte is sent', () => {
  it('accepts up to and including the cap', () => {
    expect(checkAvatarBytes(AVATAR_MAX_BYTES).ok).toBe(true);
  });
  it('refuses one byte over, and an empty blob', () => {
    expect(checkAvatarBytes(AVATAR_MAX_BYTES + 1)).toEqual({ ok: false, failure: 'tooLarge' });
    expect(checkAvatarBytes(0).ok).toBe(false);
  });
});

describe('uploadFailure', () => {
  it('403 is an expired upload link, 0 is no answer, anything else is a failure', () => {
    expect(uploadFailure(403)).toBe('expired');
    expect(uploadFailure(0)).toBe('network');
    expect(uploadFailure(400)).toBe('failed');
    expect(uploadFailure(500)).toBe('failed');
  });
});

/** A canvas that records the draw and answers `toBlob` with whatever the "browser" can encode. */
function fakeDeps(
  options: {
    width?: number;
    height?: number;
    encodes?: readonly string[];
    /** Bytes of the blob for the n-th `toBlob` call (the last one repeats). */
    bytes?: readonly number[];
    decodeFails?: boolean;
  } = {},
) {
  const { width = 1600, height = 900, encodes = ['image/webp', 'image/jpeg'], bytes = [40_000] } = options;
  const draws: Array<{ image: Size; transform: DrawTransform; background: string }> = [];
  const encoded: Array<{ type: string; quality: number }> = [];
  const decodedAt: Array<number | undefined> = [];
  const close = vi.fn();
  const canvas: CropCanvas = {
    width: 0,
    height: 0,
    draw: (_source, image, transform, background) => {
      draws.push({ image, transform, background });
      return true;
    },
    // A browser that cannot encode the type hands back a PNG, not null.
    toBlob: (type, quality) => {
      encoded.push({ type, quality });
      const size = bytes[Math.min(encoded.length - 1, bytes.length - 1)] ?? 0;
      return Promise.resolve(
        new Blob([new Uint8Array(size)], { type: encodes.includes(type) ? type : 'image/png' }),
      );
    },
  };
  const deps: AvatarImageDeps = {
    decode: (_file, maxEdge) => {
      decodedAt.push(maxEdge);
      return options.decodeFails === true
        ? Promise.reject(new Error('not an image'))
        : Promise.resolve({ width, height, source: 'bitmap', close });
    },
    createCanvas: () => canvas,
  };
  return { deps, canvas, draws, encoded, decodedAt, close };
}

const file = new Blob(['x'], { type: 'image/png' });
const SHOT: Size = { width: 1600, height: 900 };
const fill = fillView(SHOT, 1);

describe('renderAvatar', () => {
  it('draws the view into a square at the cap, filled white, and encodes WebP', async () => {
    const { deps, canvas, draws, close } = fakeDeps();
    const result = await renderAvatar(file, fill, deps);
    expect(result.ok && result.contentType).toBe('image/webp');
    expect(canvas.width).toBe(512);
    expect(canvas.height).toBe(512);
    expect(draws).toHaveLength(1);
    expect(draws[0]?.background).toBe('#ffffff');
    // Filled 16:9 in a 512 square: the short side (900) meets the frame, centred.
    expect(draws[0]?.transform.scale).toBeCloseTo(512 / 900);
    expect(draws[0]?.transform.tx).toBe(256);
    expect(draws[0]?.transform.ty).toBe(256);
    expect(close).toHaveBeenCalled();
  });

  it('draws what the editor drew: a zoomed, moved view lands in the same place at output scale', async () => {
    const { deps, draws } = fakeDeps();
    const view = zoomTo(fillView(SHOT, 1), 2, SHOT, 1, { x: 0.25, y: 0 });
    await renderAvatar(file, view, deps);
    expect(draws[0]?.transform.tx).toBeCloseTo(256 + view.x * 512);
    expect(draws[0]?.transform.rotation).toBe(0);
  });

  it('decodes the file at the output edge, not the editor’s preview edge', async () => {
    const { deps, decodedAt } = fakeDeps();
    await renderAvatar(file, fill, deps);
    expect(decodedAt).toEqual([OUTPUT_SOURCE_MAX_EDGE_PX]);
  });

  it('never upscales: a 200 px photo gives a 200 px avatar', async () => {
    const { deps, canvas } = fakeDeps({ width: 200, height: 200 });
    await renderAvatar(file, fillView({ width: 200, height: 200 }, 1), deps);
    expect(canvas.width).toBe(200);
    expect(canvas.height).toBe(200);
  });

  it('falls back to JPEG when the browser cannot encode WebP', async () => {
    const { deps } = fakeDeps({ encodes: ['image/jpeg'] });
    const result = await renderAvatar(file, fill, deps);
    expect(result.ok && result.contentType).toBe('image/jpeg');
  });

  it('refuses when it encodes neither', async () => {
    const { deps } = fakeDeps({ encodes: [] });
    expect(await renderAvatar(file, fill, deps)).toEqual({ ok: false, failure: 'unreadable' });
  });

  it('refuses an image still over the byte cap after the lowest quality', async () => {
    const { deps, close, encoded } = fakeDeps({ bytes: [AVATAR_MAX_BYTES + 1] });
    expect(await renderAvatar(file, fill, deps)).toEqual({ ok: false, failure: 'tooLarge' });
    expect(close).toHaveBeenCalled();
    // Every quality of both types was tried before giving up.
    expect(encoded).toHaveLength(8);
  });

  it('a file that does not decode is unreadable', async () => {
    const { deps } = fakeDeps({ decodeFails: true });
    expect(await renderAvatar(file, fill, deps)).toEqual({ ok: false, failure: 'unreadable' });
  });
});

describe('renderCrop — the cover', () => {
  it('cuts a 3:1 file, 1500 wide at most, WebP', async () => {
    const photo: Size = { width: 4000, height: 3000 };
    const { deps, canvas, draws } = fakeDeps({ width: 4000, height: 3000 });
    const result = await renderCrop(file, fillView(photo, 3), COVER_CROP, deps);
    expect(result.ok && result.contentType).toBe('image/webp');
    expect(canvas.width).toBe(1500);
    expect(canvas.height).toBe(500);
    // Filled 4:3 into 3:1: the width meets the frame.
    expect(draws[0]?.transform.scale).toBeCloseTo(1500 / 4000);
  });

  it('shows the whole photo with Fit, white bands above and below', async () => {
    const photo: Size = { width: 1000, height: 1000 };
    const { deps, draws } = fakeDeps({ width: 1000, height: 1000 });
    await renderCrop(file, fitView(), COVER_CROP, deps);
    // Fit: the 1000 px height meets the 500 px frame height.
    expect(draws[0]?.transform.scale).toBeCloseTo(500 / photo.height);
    expect(draws[0]?.background).toBe('#ffffff');
  });

  it('steps the quality down until the file fits, and reports the first type that fits', async () => {
    // Over the cap at 0.85 and 0.75, under it at 0.65.
    const { deps, encoded } = fakeDeps({
      bytes: [COVER_MAX_BYTES + 5, COVER_MAX_BYTES + 1, COVER_MAX_BYTES - 1],
    });
    const result = await renderCrop(file, fillView(SHOT, 3), COVER_CROP, deps);
    expect(result.ok && result.contentType).toBe('image/webp');
    expect(encoded.map((entry) => entry.quality)).toEqual([0.85, 0.75, 0.65]);
  });

  it('the cover cap is the avatar cap', () => {
    expect(COVER_MAX_BYTES).toBe(AVATAR_MAX_BYTES);
    expect(COVER_CROP.maxBytes).toBe(COVER_MAX_BYTES);
  });
});

describe('submitAvatar and submitCover — upload-url, presigned POST, set by key', () => {
  const rendered = {
    blob: new Blob([new Uint8Array(100)], { type: 'image/webp' }),
    contentType: 'image/webp' as const,
  };
  const presigned = {
    url: 'https://bucket',
    fields: { key: 'avatars/users/u/1.webp' },
    key: 'avatars/users/u/1.webp',
  };

  function target(overrides: Partial<AvatarTarget> = {}) {
    const setAvatar = vi.fn<AvatarTarget['setAvatar']>(() => Promise.resolve({ ok: true, value: undefined }));
    const requestUploadUrl = vi.fn<AvatarTarget['requestUploadUrl']>(() =>
      Promise.resolve({ ok: true, value: presigned }),
    );
    return { requestUploadUrl, setAvatar, ...overrides };
  }

  it('asks with the real type and size, uploads, then sets the key it was given', async () => {
    const t = target();
    const upload = vi.fn(() => Promise.resolve({ ok: true } as const));
    expect(await submitAvatar(rendered, t, upload)).toEqual({ ok: true });
    expect(t.requestUploadUrl).toHaveBeenCalledWith({ contentType: 'image/webp', sizeBytes: 100 });
    expect(upload).toHaveBeenCalledWith(presigned.url, presigned.fields, rendered.blob);
    expect(t.setAvatar).toHaveBeenCalledWith(presigned.key);
  });

  it('an expired upload link never sets the key', async () => {
    const t = target();
    const result = await submitAvatar(rendered, t, () => Promise.resolve({ ok: false, status: 403 }));
    expect(result).toEqual({ ok: false, failure: 'expired' });
    expect(t.setAvatar).not.toHaveBeenCalled();
  });

  it('no answer from S3 is a network failure', async () => {
    const result = await submitAvatar(rendered, target(), () => Promise.resolve({ ok: false, status: 0 }));
    expect(result).toEqual({ ok: false, failure: 'network' });
  });

  it("a refusal from the API keeps the server's words; a transport failure is network", async () => {
    const refused = target({
      requestUploadUrl: () =>
        Promise.resolve({ ok: false, error: { code: 'FORBIDDEN', message: 'only the owner', status: 403 } }),
    });
    const upload = vi.fn(() => Promise.resolve({ ok: true } as const));
    expect(await submitAvatar(rendered, refused, upload)).toEqual({
      ok: false,
      failure: 'failed',
      reason: 'only the owner',
    });
    expect(upload).not.toHaveBeenCalled();

    const offline = target({
      setAvatar: () =>
        Promise.resolve({ ok: false, error: { code: 'NETWORK', message: 'x', clientText: 'network' } }),
    });
    expect(await submitAvatar(rendered, offline, upload)).toEqual({ ok: false, failure: 'network' });
  });
});

describe('submitCover (D-166)', () => {
  const rendered = {
    blob: new Blob([new Uint8Array(100)], { type: 'image/webp' }),
    contentType: 'image/webp' as const,
  };

  it('uploads, then sets the key through setCover, never setAvatar', async () => {
    const setCover = vi.fn<CoverTarget['setCover']>(() => Promise.resolve({ ok: true, value: undefined }));
    const requestUploadUrl = vi.fn<CoverTarget['requestUploadUrl']>(() =>
      Promise.resolve({
        ok: true,
        value: { url: 'https://bucket', fields: { key: 'k' }, key: 'avatars/users/u/2.webp' },
      }),
    );
    const upload = vi.fn(() => Promise.resolve({ ok: true } as const));

    expect(await submitCover(rendered, { requestUploadUrl, setCover }, upload)).toEqual({ ok: true });
    expect(requestUploadUrl).toHaveBeenCalledWith({ contentType: 'image/webp', sizeBytes: 100 });
    expect(setCover).toHaveBeenCalledWith('avatars/users/u/2.webp');
  });

  it('a refusal from the API keeps the server’s words', async () => {
    const result = await submitCover(
      rendered,
      {
        requestUploadUrl: () =>
          Promise.resolve({ ok: false, error: { code: 'RATE_LIMITED', message: 'slow down', status: 429 } }),
        setCover: () => Promise.resolve({ ok: true, value: undefined }),
      },
      () => Promise.resolve({ ok: true }),
    );
    expect(result).toEqual({ ok: false, failure: 'failed', reason: 'slow down' });
  });
});
