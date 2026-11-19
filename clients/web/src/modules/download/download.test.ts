// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApkInfo } from '@web/modules/download/model/apkInfo';
import { I18nProvider } from '@web/shared/i18n';
import type { Locale } from '@web/shared/i18n';

/**
 * The download surfaces at the level a person reaches them: which of the four
 * audiences sees which control, and that "no APK published" and "inside the
 * installed app" both leave no trace on the sign-in page or in settings. Only
 * the fetch of `version.json` is replaced; markup and platform logic are real.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const INFO: ApkInfo = {
  version: '1.0.3',
  versionCode: 3,
  builtAt: '2026-11-19T10:00:00Z',
  sizeBytes: 24_300_000,
  sha256: 'a'.repeat(64),
  certSha256: 'b'.repeat(64),
  file: 'ott-chat-1.0.3.apk',
};

const fetchApkInfo = vi.fn<() => Promise<ApkInfo | null>>();
vi.mock('@web/modules/download/services/apkInfoService', () => ({ fetchApkInfo: () => fetchApkInfo() }));

const { DownloadPage } = await import('./pages/DownloadPage');
const { ApkDownloadLink } = await import('./components/ApkDownloadLink');
const { AndroidBanner } = await import('./components/AndroidBanner');

const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/126 Mobile Safari/537.36';
const ZALO = `${ANDROID} Zalo/1.0`;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Safari/605.1.15';
const DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/126 Safari/537.36';

let container: HTMLElement;
let root: Root;

/** A fresh root each call: `I18nProvider` reads `initialLocale` once, at mount. */
const mount = async (node: ReturnType<typeof createElement>, locale: Locale = 'vi') => {
  act(() => root.unmount());
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(I18nProvider, { initialLocale: locale, children: node }));
  });
};
const text = () => container.textContent ?? '';
const link = (href: string) => container.querySelector(`a[href="${href}"]`);

beforeEach(() => {
  fetchApkInfo.mockReset();
  window.localStorage.clear();
  delete (globalThis as { Capacitor?: unknown }).Capacitor;
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});

describe('DownloadPage', () => {
  it('Android: a Download APK button to the versioned file, the steps, the warning and both digests', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(DownloadPage, { userAgent: ANDROID, origin: 'https://chat.phufamily.com' }));
    const button = link('/download/ott-chat-1.0.3.apk');
    expect(button?.textContent).toBe('Tải APK');
    expect(button?.hasAttribute('download')).toBe(true);
    expect(text()).toContain('Phiên bản 1.0.3 · 24,3 MB');
    expect(text()).toContain('Chrome hoặc Play Protect có thể cảnh báo');
    expect(container.querySelectorAll('ol li')).toHaveLength(4);
    expect(text()).toContain('a'.repeat(64));
    expect(text()).toContain('b'.repeat(64));
    expect(container.querySelector('svg[role="img"]')).toBeNull();
  });

  it('tells people to keep Play Protect on, in both languages', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(DownloadPage, { userAgent: ANDROID, origin: 'https://x.test' }), 'vi');
    expect(text()).toContain('Không tắt Play Protect');
    await mount(createElement(DownloadPage, { userAgent: ANDROID, origin: 'https://x.test' }), 'en');
    expect(text()).toContain('Do not turn Play Protect off');
  });

  it('desktop: a QR code and the page URL instead of the big button', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(
      createElement(DownloadPage, {
        userAgent: DESKTOP,
        maxTouchPoints: 0,
        origin: 'https://chat.phufamily.com',
      }),
    );
    const qr = container.querySelector('svg[role="img"]');
    expect(qr?.getAttribute('aria-label')).toBe('Mã QR mở https://chat.phufamily.com/download');
    expect(qr?.querySelector('path')?.getAttribute('d')?.length).toBeGreaterThan(100);
    expect(text()).toContain('https://chat.phufamily.com/download');
    expect(text()).not.toContain('Tải APK');
  });

  it('iPhone: the Safari Add to Home Screen steps, and no APK', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(DownloadPage, { userAgent: IPHONE, origin: 'https://x.test' }), 'en');
    expect(text()).toContain('There is no iOS app');
    expect(container.querySelectorAll('ol li')).toHaveLength(3);
    expect(text()).toContain('Add to Home Screen');
    expect(text()).not.toContain('Download APK');
    await mount(createElement(DownloadPage, { userAgent: IPHONE, origin: 'https://x.test' }), 'vi');
    expect(text()).toContain('Thêm vào MH chính');
    expect(link('/download/ott-chat-1.0.3.apk')).toBeNull();
  });

  it('Zalo / Facebook in-app browser: says to open Chrome and withholds the download button', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(DownloadPage, { userAgent: ZALO, origin: 'https://chat.phufamily.com' }));
    expect(text()).toContain('Mở trang này bằng Chrome');
    expect(text()).toContain('https://chat.phufamily.com/download');
    expect(link('/download/ott-chat-1.0.3.apk')).toBeNull();
  });

  it('says so, and offers nothing to download, when no APK is published', async () => {
    fetchApkInfo.mockResolvedValue(null);
    await mount(createElement(DownloadPage, { userAgent: ANDROID, origin: 'https://x.test' }));
    expect(text()).toContain('Ứng dụng Android chưa có sẵn');
    expect(container.querySelector('a[download]')).toBeNull();
  });
});

describe('ApkDownloadLink', () => {
  it('links to /download with the version and size, in either language', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(ApkDownloadLink));
    expect(link('/download')?.textContent).toBe('Tải ứng dụng AndroidPhiên bản 1.0.3 · 24,3 MB');
    await mount(createElement(ApkDownloadLink), 'en');
    expect(link('/download')?.textContent).toBe('Download Android appVersion 1.0.3 · 24.3 MB');
  });

  it('is hidden when version.json is missing (404, wrong shape, offline)', async () => {
    fetchApkInfo.mockResolvedValue(null);
    await mount(createElement(ApkDownloadLink));
    expect(container.innerHTML).toBe('');
  });

  it('is hidden inside the native Capacitor app, and does not even fetch', async () => {
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(ApkDownloadLink));
    expect(container.innerHTML).toBe('');
    expect(fetchApkInfo).not.toHaveBeenCalled();
  });
});

describe('AndroidBanner', () => {
  const asUserAgent = (ua: string) => vi.stubGlobal('navigator', { userAgent: ua, maxTouchPoints: 5 });

  it('shows on an Android phone, and stays dismissed once dismissed', async () => {
    asUserAgent(ANDROID);
    fetchApkInfo.mockResolvedValue(INFO);
    await mount(createElement(AndroidBanner));
    expect(link('/download')?.textContent).toBe('Tải ứng dụng Android');
    await act(async () => {
      container.querySelector('button')?.click();
    });
    expect(container.innerHTML).toBe('');
    await mount(createElement(AndroidBanner));
    expect(container.innerHTML).toBe('');
  });

  it('does not show on desktop, iPhone or inside the native app', async () => {
    fetchApkInfo.mockResolvedValue(INFO);
    asUserAgent(DESKTOP);
    await mount(createElement(AndroidBanner));
    expect(container.innerHTML).toBe('');
    asUserAgent(IPHONE);
    await mount(createElement(AndroidBanner));
    expect(container.innerHTML).toBe('');
    asUserAgent(ANDROID);
    (globalThis as { Capacitor?: unknown }).Capacitor = { isNativePlatform: () => true };
    await mount(createElement(AndroidBanner));
    expect(container.innerHTML).toBe('');
  });
});
