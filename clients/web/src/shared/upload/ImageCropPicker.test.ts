// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '@web/shared/i18n';
import type { Locale } from '@web/shared/i18n';
import type { AvatarImageDeps, CropCanvas, ImageUploadTarget } from './avatarImage';
import { AvatarPicker, CoverPicker } from './AvatarPicker';
import { COVER_CROP } from './cropModel';
import type { DrawTransform, Size } from './cropModel';

/**
 * The crop editor at the level a person reaches it: pick a file, move and zoom
 * it with the keyboard, the wheel and the buttons, press "Use", and see exactly
 * that crop leave. The browser's decoder and canvas are replaced (jsdom and
 * happy-dom draw nothing); the markup, the events and the wiring are real.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PHOTO: Size = { width: 1600, height: 900 };

function fakeDeps(photo: Size = PHOTO) {
  const draws: Array<{ transform: DrawTransform; size: Size }> = [];
  const canvases: CropCanvas[] = [];
  const deps: AvatarImageDeps = {
    decode: () => Promise.resolve({ ...photo, source: 'bitmap', close: () => undefined }),
    createCanvas: () => {
      const canvas: CropCanvas = {
        width: 0,
        height: 0,
        draw: (_source, _image, transform) => {
          draws.push({ transform, size: { width: canvas.width, height: canvas.height } });
          return true;
        },
        toBlob: (type) => Promise.resolve(new Blob([new Uint8Array(1000)], { type })),
      };
      canvases.push(canvas);
      return canvas;
    },
  };
  return { deps, draws };
}

let container: HTMLElement;
let root: Root;

const flush = () => act(async () => void (await Promise.resolve()));

function render(node: ReturnType<typeof createElement>, locale: Locale = 'en') {
  act(() => {
    root.render(createElement(I18nProvider, { initialLocale: locale, children: node }));
  });
}

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // `uploadToPresignedPost` is a real `fetch` to S3; here it always lands.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve({ ok: true, status: 204 })),
  );
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

const fileInput = () => container.querySelector<HTMLInputElement>('input[type="file"]')!;
const button = (name: string) => {
  const found = [...container.querySelectorAll('button')].find(
    (candidate) => candidate.textContent === name || candidate.getAttribute('aria-label') === name,
  );
  if (found === undefined) throw new Error(`no button ${name}`);
  return found;
};
const stage = () => container.querySelector<HTMLCanvasElement>('canvas[role="group"]')!;
const slider = () => container.querySelector<HTMLInputElement>('input[type="range"]')!;

const pick = async (name = 'shot.png', type = 'image/png', size = 1000) => {
  const file = new File([new Uint8Array(size)], name, { type });
  Object.defineProperty(fileInput(), 'files', { value: [file], configurable: true });
  await act(async () => {
    fileInput().dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
  });
  await flush();
};

const key = (name: string) =>
  act(() => {
    stage().dispatchEvent(new KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true }));
  });

function target() {
  const requestUploadUrl = vi.fn<ImageUploadTarget['requestUploadUrl']>(() =>
    Promise.resolve({
      ok: true,
      value: { url: 'https://bucket', fields: { key: 'k' }, key: 'avatars/users/u1/x.webp' },
    }),
  );
  const setAvatar = vi.fn<(key: string) => Promise<{ ok: true; value: undefined }>>(() =>
    Promise.resolve({ ok: true, value: undefined }),
  );
  const setCover = vi.fn<(key: string) => Promise<{ ok: true; value: undefined }>>(() =>
    Promise.resolve({ ok: true, value: undefined }),
  );
  return { requestUploadUrl, setAvatar, setCover };
}

describe('the avatar crop editor', () => {
  it('shows nothing but the change button until a file is picked', () => {
    render(createElement(AvatarPicker, { target: target(), shape: 'circle', onSaved: () => undefined }));
    expect(button('Change photo')).toBeDefined();
    expect(stage()).toBeNull();
  });

  it('opens the editor on a pick: a labelled stage, the controls, and previews at the sizes it will have', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();

    expect(stage().getAttribute('aria-label')).toContain('Photo crop area');
    expect(stage().getAttribute('tabindex')).toBe('0');
    // Touch: the stage must not scroll or zoom the page under a finger.
    expect(stage().className).toContain('touch-none');
    expect(slider().getAttribute('aria-label')).toBe('Zoom');
    for (const name of ['Fit', 'Fill', 'Rotate', 'Reset', 'Zoom in', 'Zoom out']) {
      expect(button(name)).toBeDefined();
    }
    const previews = [...container.querySelectorAll('[data-testid="crop-previews"] canvas')].map((c) => [
      (c as HTMLCanvasElement).style.width,
      (c as HTMLCanvasElement).style.height,
    ]);
    expect(previews).toEqual([
      ['96px', '96px'],
      ['40px', '40px'],
    ]);
  });

  it('starts filled: a 16:9 shot in a circle is zoomed to 16/9, and the slider says so aloud', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();
    expect(Number(slider().value)).toBeCloseTo(1920 / 1080, 1);
    expect(slider().getAttribute('aria-valuetext')).toBe('Zoom 1.8 times');
    expect(slider().min).toBe('1');
    expect(slider().max).toBe('4');
  });

  it('Fit shows the whole photo (zoom 1), Fill covers the frame again', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();
    act(() => button('Fit').click());
    expect(Number(slider().value)).toBe(1);
    expect(button('Fit').getAttribute('aria-pressed')).toBe('true');
    act(() => button('Fill').click());
    expect(Number(slider().value)).toBeCloseTo(1.78, 1);
    expect(button('Fill').getAttribute('aria-pressed')).toBe('true');
  });

  it('+ and - zoom from the keyboard, and the zoom stays inside 1x..4x', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();
    const before = Number(slider().value);
    key('+');
    expect(Number(slider().value)).toBeCloseTo(before + 0.25);
    for (let press = 0; press < 30; press += 1) key('+');
    expect(Number(slider().value)).toBe(4);
    for (let press = 0; press < 40; press += 1) key('-');
    expect(Number(slider().value)).toBe(1);
  });

  it('the slider, the buttons and the wheel all zoom', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();

    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(slider(), '3');
      slider().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(Number(slider().value)).toBe(3);

    act(() => button('Zoom out').click());
    expect(Number(slider().value)).toBe(2.75);

    act(() => {
      stage().dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true, cancelable: true }));
    });
    expect(Number(slider().value)).toBeGreaterThan(2.75);
  });

  it('the wheel on the stage is claimed, so the page does not scroll or zoom', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();
    const event = new WheelEvent('wheel', { deltaY: 40, bubbles: true, cancelable: true });
    act(() => void stage().dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
  });

  it('Reset returns to Fill, not to wherever it was left', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();
    for (let press = 0; press < 6; press += 1) key('+');
    act(() => button('Reset').click());
    expect(Number(slider().value)).toBeCloseTo(1.78, 1);
  });

  it('"Use photo" sends the crop that was on screen: moved, zoomed and rotated, and sets the returned key', async () => {
    const { deps, draws } = fakeDeps();
    const t = target();
    const saved = vi.fn();
    render(createElement(AvatarPicker, { target: t, shape: 'circle', onSaved: saved, imageDeps: deps }));
    await pick();

    act(() => button('Fit').click());
    key('+'); // 1.25
    key('+'); // 1.5
    key('ArrowRight');
    act(() => button('Rotate').click()); // a turned photo starts filled
    expect(Number(slider().value)).toBeCloseTo(1.78, 1);

    await act(async () => {
      button('Use photo').click();
      await Promise.resolve();
    });
    await flush();
    await flush();

    expect(draws).toHaveLength(1);
    expect(draws[0]?.transform.rotation).toBe(90);
    expect(draws[0]?.size).toEqual({ width: 512, height: 512 });
    expect(t.requestUploadUrl).toHaveBeenCalledWith({ contentType: 'image/webp', sizeBytes: 1000 });
    expect(t.setAvatar).toHaveBeenCalledWith('avatars/users/u1/x.webp');
    expect(saved).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Photo updated.');
    // The pick is closed again.
    expect(stage()).toBeNull();
  });

  const pointer = (type: string, id: number, x: number, y: number) =>
    act(() => {
      stage().dispatchEvent(
        new PointerEvent(type, { pointerId: id, clientX: x, clientY: y, bubbles: true, cancelable: true }),
      );
    });

  it('dragging with one finger moves the photo by the same fraction of the frame, and it is what gets sent', async () => {
    const { deps, draws } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();

    pointer('pointerdown', 1, 100, 100);
    pointer('pointermove', 1, 140, 100); // 40 px right of a 280 px frame
    pointer('pointerup', 1, 140, 100);
    pointer('pointermove', 1, 200, 100); // no longer pressed: ignored

    await act(async () => {
      button('Use photo').click();
      await Promise.resolve();
    });
    await flush();
    await flush();
    expect(draws[0]?.transform.tx).toBeCloseTo(256 + (40 / 280) * 512, 3);
  });

  it('a drag cannot pull the photo off the frame: the transform stops at the photo’s edge', async () => {
    const { deps, draws } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();

    pointer('pointerdown', 1, 0, 100);
    pointer('pointermove', 1, 5000, 100);
    await act(async () => {
      button('Use photo').click();
      await Promise.resolve();
    });
    await flush();
    await flush();
    // 16:9 filled into a square overhangs by (16/9 - 1) / 2 frames each side.
    expect(draws[0]?.transform.tx).toBeCloseTo(256 + ((1920 / 1080 - 1) / 2) * 512, 3);
  });

  it('two fingers spreading apart zoom in', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    await pick();
    const before = Number(slider().value);

    pointer('pointerdown', 1, 100, 100);
    pointer('pointerdown', 2, 200, 100);
    pointer('pointermove', 2, 300, 100); // the gap doubles
    expect(Number(slider().value)).toBeGreaterThan(before * 1.9);
    pointer('pointerup', 2, 300, 100);
    pointer('pointerup', 1, 100, 100);
  });

  it('refuses a file that is not an image the app can decode, naming why, before decoding it', async () => {
    const decode = vi.fn();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: { decode, createCanvas: () => ({}) as CropCanvas },
      }),
    );
    await pick('doc.pdf', 'application/pdf');
    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'Choose a JPEG, PNG, WebP or GIF',
    );
    expect(decode).not.toHaveBeenCalled();
  });

  it('an image that will not decode is reported as unreadable and leaves no editor behind', async () => {
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: { decode: () => Promise.reject(new Error('bad')), createCanvas: () => ({}) as CropCanvas },
      }),
    );
    await pick();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('could not be read');
    expect(stage()).toBeNull();
  });

  it('Cancel closes the editor without sending anything', async () => {
    const { deps } = fakeDeps();
    const t = target();
    render(
      createElement(AvatarPicker, { target: t, shape: 'circle', onSaved: () => undefined, imageDeps: deps }),
    );
    await pick();
    act(() => button('Cancel').click());
    expect(stage()).toBeNull();
    expect(t.requestUploadUrl).not.toHaveBeenCalled();
  });

  it('speaks Vietnamese: every label of the editor is in the catalogue', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(AvatarPicker, {
        target: target(),
        shape: 'circle',
        onSaved: () => undefined,
        imageDeps: deps,
      }),
      'vi',
    );
    await pick();
    for (const name of ['Vừa khung', 'Lấp đầy', 'Xoay', 'Đặt lại', 'Phóng to', 'Thu nhỏ', 'Dùng ảnh này']) {
      expect(button(name)).toBeDefined();
    }
    expect(slider().getAttribute('aria-label')).toBe('Thu phóng');
    expect(container.textContent).toContain('Xem trước');
  });
});

describe('the cover crop editor', () => {
  it('is a wide banner stage with one mini-banner preview, and says "Add cover" while there is none', async () => {
    const { deps } = fakeDeps();
    render(
      createElement(CoverPicker, {
        target: target(),
        hasCover: false,
        onSaved: () => undefined,
        imageDeps: deps,
      }),
    );
    expect(button('Add cover')).toBeDefined();
    await pick();

    expect(stage().getAttribute('aria-label')).toContain('Cover crop area');
    expect(container.querySelectorAll('[data-testid="crop-previews"] canvas')).toHaveLength(1);
    // A 16:9 shot in a 3:1 banner: Fill is 3 / (16/9).
    expect(Number(slider().value)).toBeCloseTo(3 / (1920 / 1080), 1);
  });

  it('says "Change cover" when there is one', () => {
    render(
      createElement(CoverPicker, {
        target: target(),
        hasCover: true,
        onSaved: () => undefined,
        imageDeps: fakeDeps().deps,
      }),
    );
    expect(button('Change cover')).toBeDefined();
  });

  it('"Use cover" cuts a 3:1 file and sets it through setCover, never setAvatar', async () => {
    const { deps, draws } = fakeDeps({ width: 4000, height: 3000 });
    const t = target();
    const saved = vi.fn();
    render(createElement(CoverPicker, { target: t, hasCover: false, onSaved: saved, imageDeps: deps }));
    await pick();

    await act(async () => {
      button('Use cover').click();
      await Promise.resolve();
    });
    await flush();
    await flush();

    expect(draws[0]?.size).toEqual({ width: COVER_CROP.maxWidth, height: COVER_CROP.maxWidth / 3 });
    expect(t.setCover).toHaveBeenCalledWith('avatars/users/u1/x.webp');
    expect(t.setAvatar).not.toHaveBeenCalled();
    expect(container.textContent).toContain('Cover updated.');
  });
});
