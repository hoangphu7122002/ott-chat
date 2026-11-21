import { describe, expect, it } from 'vitest';
import {
  IOS_INSTALL_RESHOW_MS,
  canInstallToHomeScreen,
  dismissIosInstall,
  isIosInstallDismissed,
  isIosSafari,
  shouldShowIosInstallBanner,
} from './ios-install';
import type { InstallEnvironment } from './ios-install';
import type { KeyValueStorage } from './open-in-app';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const IPHONE_CHROME =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.153 Mobile/15E148 Safari/604.1';
const IPHONE_FIREFOX =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/127.0 Mobile/15E148 Safari/605.1.15';
const IPHONE_INSTAGRAM =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 330.0';
const IPHONE_ZALO_WEBVIEW =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Zalo/24.05';
/** iPadOS 13+ asks for the desktop site by default: a Mac user agent and a touch screen. */
const IPAD_DESKTOP_UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15';
const MAC_SAFARI = IPAD_DESKTOP_UA;
const ANDROID_CHROME =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36';

const env = (over: Partial<InstallEnvironment>): InstallEnvironment => ({
  userAgent: IPHONE_SAFARI,
  maxTouchPoints: 5,
  standalone: false,
  native: false,
  ...over,
});

function memory(initial: Record<string, string> = {}): KeyValueStorage & { data: Record<string, string> } {
  const data = { ...initial };
  return {
    data,
    getItem: (key) => data[key] ?? null,
    setItem: (key, value) => {
      data[key] = value;
    },
    removeItem: (key) => {
      delete data[key];
    },
  };
}

const blocked: KeyValueStorage = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

describe('isIosSafari', () => {
  it('is true for iPhone Safari', () => {
    expect(isIosSafari(IPHONE_SAFARI, 5)).toBe(true);
  });
  it('is true for iPad Safari that sends a desktop (Mac) user agent, by its touch screen', () => {
    expect(isIosSafari(IPAD_DESKTOP_UA, 5)).toBe(true);
  });
  it('is false for a real Mac, which has no touch screen', () => {
    expect(isIosSafari(MAC_SAFARI, 0)).toBe(false);
  });
  it.each([
    ['Chrome (CriOS)', IPHONE_CHROME],
    ['Firefox (FxiOS)', IPHONE_FIREFOX],
    ['Instagram web view', IPHONE_INSTAGRAM],
    ['Zalo web view', IPHONE_ZALO_WEBVIEW],
  ])('is false for %s on iPhone', (_name, ua) => {
    expect(isIosSafari(ua, 5)).toBe(false);
  });
  it('is false on Android and desktop', () => {
    expect(isIosSafari(ANDROID_CHROME, 5)).toBe(false);
    expect(isIosSafari(DESKTOP_CHROME, 0)).toBe(false);
  });
});

describe('canInstallToHomeScreen', () => {
  it('applies to iPhone Safari in a tab', () => {
    expect(canInstallToHomeScreen(env({}))).toBe(true);
  });
  it('applies to iPad Safari with a desktop user agent', () => {
    expect(canInstallToHomeScreen(env({ userAgent: IPAD_DESKTOP_UA }))).toBe(true);
  });
  it('never when already installed (standalone)', () => {
    expect(canInstallToHomeScreen(env({ standalone: true }))).toBe(false);
  });
  it('never inside the native shell', () => {
    expect(canInstallToHomeScreen(env({ native: true }))).toBe(false);
  });
  it('never on iPhone Chrome, Android or desktop', () => {
    expect(canInstallToHomeScreen(env({ userAgent: IPHONE_CHROME }))).toBe(false);
    expect(canInstallToHomeScreen(env({ userAgent: ANDROID_CHROME }))).toBe(false);
    expect(canInstallToHomeScreen(env({ userAgent: DESKTOP_CHROME, maxTouchPoints: 0 }))).toBe(false);
  });
});

describe('dismissal', () => {
  const NOW = 1_800_000_000_000;

  it('is not dismissed before anyone dismisses it', () => {
    expect(isIosInstallDismissed(memory(), NOW)).toBe(false);
  });
  it('stays hidden inside the re-show window and returns after it', () => {
    const storage = memory();
    dismissIosInstall(storage, NOW);
    expect(isIosInstallDismissed(storage, NOW + 1)).toBe(true);
    expect(isIosInstallDismissed(storage, NOW + IOS_INSTALL_RESHOW_MS - 1)).toBe(true);
    expect(isIosInstallDismissed(storage, NOW + IOS_INSTALL_RESHOW_MS)).toBe(false);
  });
  it('a dismissal stamped in the future (clock moved back) does not hide it for good', () => {
    expect(isIosInstallDismissed(memory({ 'ott.iosInstall.dismissedAt': String(NOW + 10 ** 12) }), NOW)).toBe(
      false,
    );
  });
  it('garbage in storage counts as not dismissed', () => {
    expect(isIosInstallDismissed(memory({ 'ott.iosInstall.dismissedAt': 'abc' }), NOW)).toBe(false);
  });
  it('blocked or missing storage never throws', () => {
    expect(isIosInstallDismissed(blocked, NOW)).toBe(false);
    expect(() => dismissIosInstall(blocked, NOW)).not.toThrow();
    expect(isIosInstallDismissed(null, NOW)).toBe(false);
    expect(() => dismissIosInstall(null, NOW)).not.toThrow();
  });
});

describe('shouldShowIosInstallBanner', () => {
  const NOW = 1_800_000_000_000;
  it('shows on iPhone Safari until dismissed', () => {
    const storage = memory();
    expect(shouldShowIosInstallBanner(env({}), storage, NOW)).toBe(true);
    dismissIosInstall(storage, NOW);
    expect(shouldShowIosInstallBanner(env({}), storage, NOW + 1000)).toBe(false);
  });
  it('does not show where the guide does not apply, dismissed or not', () => {
    expect(shouldShowIosInstallBanner(env({ standalone: true }), memory(), NOW)).toBe(false);
    expect(shouldShowIosInstallBanner(env({ userAgent: ANDROID_CHROME }), memory(), NOW)).toBe(false);
  });
});
