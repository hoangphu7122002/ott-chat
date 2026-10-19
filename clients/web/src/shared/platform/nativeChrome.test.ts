// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/shared/platform/nativeChrome.test.ts
import { describe, expect, it, vi } from 'vitest';
import { applySafeAreaAndStatusBar } from '@web/shared/platform';

function fakeDoc(viewportContent = 'width=device-width, initial-scale=1.0') {
  const html = new Map<string, string>();
  const meta = { content: viewportContent };
  const doc = {
    documentElement: { setAttribute: (name: string, value: string) => html.set(name, value) },
    querySelector: (selector: string) =>
      selector === 'meta[name="viewport"]'
        ? {
            getAttribute: () => meta.content,
            setAttribute: (_: string, value: string) => {
              meta.content = value;
            },
          }
        : null,
  } as unknown as Document;
  return { doc, html, meta };
}

describe('applySafeAreaAndStatusBar (K2)', () => {
  it('web: touches nothing and loads no plugin', async () => {
    const { doc, html, meta } = fakeDoc();
    const loadStatusBar = vi.fn();

    await applySafeAreaAndStatusBar({ isNative: () => false, doc, loadStatusBar });

    expect(html.size).toBe(0);
    expect(meta.content).toBe('width=device-width, initial-scale=1.0');
    expect(loadStatusBar).not.toHaveBeenCalled();
  });

  it('native: flags the root, extends the viewport under the notch, floats the status bar with dark glyphs', async () => {
    const { doc, html, meta } = fakeDoc();
    const bar = {
      LIGHT: 'LIGHT',
      setStyle: vi.fn(async () => {}),
      setOverlaysWebView: vi.fn(async () => {}),
    };

    await applySafeAreaAndStatusBar({ isNative: () => true, doc, loadStatusBar: async () => bar });

    expect(html.has('data-native-app')).toBe(true);
    expect(meta.content).toBe('width=device-width, initial-scale=1.0, viewport-fit=cover');
    expect(bar.setOverlaysWebView).toHaveBeenCalledWith({ overlay: true });
    expect(bar.setStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
  });

  it('native: is idempotent on the viewport, and a rejected overlay call does not skip the style', async () => {
    const { doc, meta } = fakeDoc('width=device-width, viewport-fit=cover');
    const bar = {
      LIGHT: 'LIGHT',
      setStyle: vi.fn(async () => {}),
      setOverlaysWebView: vi.fn(() => Promise.reject(new Error('not available on Android 15+'))),
    };

    await applySafeAreaAndStatusBar({ isNative: () => true, doc, loadStatusBar: async () => bar });

    expect(meta.content).toBe('width=device-width, viewport-fit=cover');
    expect(bar.setStyle).toHaveBeenCalledTimes(1);
  });

  it('native: a shell without the status-bar plugin still gets its insets', async () => {
    const { doc, html } = fakeDoc();

    await expect(
      applySafeAreaAndStatusBar({
        isNative: () => true,
        doc,
        loadStatusBar: () => Promise.reject(new Error('no plugin')),
      }),
    ).resolves.toBeUndefined();

    expect(html.has('data-native-app')).toBe(true);
  });
});
