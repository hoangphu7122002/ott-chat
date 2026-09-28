import { describe, expect, it, vi } from 'vitest';
import { AVATAR_MAX_BYTES, AVATAR_MAX_EDGE_PX } from '@chat/contract/api/avatar';
import type { AvatarCanvas, AvatarImageDeps, AvatarTarget, CropRect } from './avatarImage';
import {
  AVATAR_INPUT_MAX_BYTES,
  CENTRED,
  checkAvatarBytes,
  checkAvatarInput,
  panByDrag,
  renderAvatar,
  squareCrop,
  submitAvatar,
  targetEdge,
  uploadFailure,
} from './avatarImage';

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

describe('squareCrop', () => {
  it('centres the largest square on a landscape picture', () => {
    expect(squareCrop(1600, 900)).toEqual({ sx: 350, sy: 0, size: 900 });
  });
  it('centres on a portrait picture', () => {
    expect(squareCrop(900, 1600)).toEqual({ sx: 0, sy: 350, size: 900 });
  });
  it('a square picture is its own crop', () => {
    expect(squareCrop(512, 512, { x: 0, y: 1 })).toEqual({ sx: 0, sy: 0, size: 512 });
  });
  it('pan moves along the long axis only, and clamps', () => {
    expect(squareCrop(1600, 900, { x: 0, y: 1 })).toEqual({ sx: 0, sy: 0, size: 900 });
    expect(squareCrop(1600, 900, { x: 1, y: 0 })).toEqual({ sx: 700, sy: 0, size: 900 });
    expect(squareCrop(1600, 900, { x: 7, y: -3 })).toEqual({ sx: 700, sy: 0, size: 900 });
  });
});

describe('targetEdge', () => {
  it('caps at the contract edge', () => {
    expect(targetEdge(3000)).toBe(AVATAR_MAX_EDGE_PX);
  });
  it('never upscales a small crop', () => {
    expect(targetEdge(200)).toBe(200);
  });
  it('is at least one pixel', () => {
    expect(targetEdge(0)).toBe(1);
  });
});

describe('panByDrag', () => {
  const landscape = { width: 2000, height: 1000 }; // in a 200px view: 400 wide, 200 free

  it('dragging right shows more of the left', () => {
    expect(panByDrag(CENTRED, 100, 0, landscape, 200)).toEqual({ x: 0, y: 0.5 });
  });
  it('dragging left shows more of the right, and clamps at the edge', () => {
    expect(panByDrag(CENTRED, -50, 0, landscape, 200).x).toBeCloseTo(0.75);
    expect(panByDrag(CENTRED, -1000, 0, landscape, 200).x).toBe(1);
  });
  it('the short axis does not move', () => {
    expect(panByDrag(CENTRED, 0, 80, landscape, 200)).toEqual(CENTRED);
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
    bytes?: number;
    decodeFails?: boolean;
  } = {},
) {
  const { width = 1600, height = 900, encodes = ['image/webp', 'image/jpeg'], bytes = 40_000 } = options;
  const draws: Array<{ crop: CropRect; edge: number }> = [];
  const close = vi.fn();
  const canvas: AvatarCanvas = {
    width: 0,
    height: 0,
    draw: (_source, crop, edge) => {
      draws.push({ crop, edge });
      return true;
    },
    // A browser that cannot encode the type hands back a PNG, not null.
    toBlob: (type) =>
      Promise.resolve(
        new Blob([new Uint8Array(bytes)], { type: encodes.includes(type) ? type : 'image/png' }),
      ),
  };
  const deps: AvatarImageDeps = {
    decode: () =>
      options.decodeFails === true
        ? Promise.reject(new Error('not an image'))
        : Promise.resolve({ width, height, source: 'bitmap', close }),
    createCanvas: () => canvas,
  };
  return { deps, canvas, draws, close };
}

const file = new Blob(['x'], { type: 'image/png' });

describe('renderAvatar', () => {
  it('crops square, resizes to the cap and encodes WebP', async () => {
    const { deps, canvas, draws, close } = fakeDeps();
    const result = await renderAvatar(file, CENTRED, deps);
    expect(result.ok && result.contentType).toBe('image/webp');
    expect(canvas.width).toBe(512);
    expect(canvas.height).toBe(512);
    expect(draws).toEqual([{ crop: { sx: 350, sy: 0, size: 900 }, edge: 512 }]);
    expect(close).toHaveBeenCalled();
  });

  it('falls back to JPEG when the browser cannot encode WebP', async () => {
    const { deps } = fakeDeps({ encodes: ['image/jpeg'] });
    const result = await renderAvatar(file, CENTRED, deps);
    expect(result.ok && result.contentType).toBe('image/jpeg');
  });

  it('refuses when it encodes neither', async () => {
    const { deps } = fakeDeps({ encodes: [] });
    expect(await renderAvatar(file, CENTRED, deps)).toEqual({ ok: false, failure: 'unreadable' });
  });

  it('refuses an encoded avatar over the byte cap', async () => {
    const { deps, close } = fakeDeps({ bytes: AVATAR_MAX_BYTES + 1 });
    expect(await renderAvatar(file, CENTRED, deps)).toEqual({ ok: false, failure: 'tooLarge' });
    expect(close).toHaveBeenCalled();
  });

  it('a file that does not decode is unreadable', async () => {
    const { deps } = fakeDeps({ decodeFails: true });
    expect(await renderAvatar(file, CENTRED, deps)).toEqual({ ok: false, failure: 'unreadable' });
  });
});

describe('submitAvatar — upload-url, presigned POST, set by key', () => {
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
