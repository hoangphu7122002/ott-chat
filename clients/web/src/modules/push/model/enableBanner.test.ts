// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push/model/enableBanner.test.ts
import { describe, expect, it } from 'vitest';
import {
  ENABLE_BANNER_REOFFER_MS,
  enableBannerChannel,
  readEnableBannerDismissedAt,
  rememberEnableBannerDismissed,
} from './enableBanner';
import type { EnableBannerFacts } from './enableBanner';

const NOW = 1_800_000_000_000;
const base: EnableBannerFacts = {
  web: 'hidden',
  webPermission: undefined,
  android: 'unavailable',
  androidPermission: 'denied',
  dismissedAt: null,
  now: NOW,
};
const web = (over: Partial<EnableBannerFacts> = {}): EnableBannerFacts => ({
  ...base,
  web: 'off',
  webPermission: 'default',
  ...over,
});
const android = (over: Partial<EnableBannerFacts> = {}): EnableBannerFacts => ({
  ...base,
  android: 'off',
  androidPermission: 'prompt',
  ...over,
});

function memory(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => void (data[k] = v),
    removeItem: (k: string) => void delete data[k],
  };
}

describe('enableBannerChannel (D-192)', () => {
  it('offers Web Push when undecided and not subscribed', () => {
    expect(enableBannerChannel(web())).toBe('webpush');
  });

  it('offers FCM in the Android app when Android has not been asked', () => {
    expect(enableBannerChannel(android())).toBe('fcm');
  });

  it.each(['granted', 'denied'] as const)('never offers Web Push once the browser said %s', (p) => {
    expect(enableBannerChannel(web({ webPermission: p }))).toBeNull();
  });

  it.each(['on', 'denied', 'needs-install', 'hidden', 'loading', 'failed'] as const)(
    'no banner for web view %s (iPhone tab is IosInstallBanner)',
    (view) => {
      expect(enableBannerChannel(web({ web: view }))).toBeNull();
    },
  );

  it('never offers FCM when Android granted, refused or the row is off by choice', () => {
    expect(enableBannerChannel(android({ androidPermission: 'granted' }))).toBeNull();
    expect(enableBannerChannel(android({ androidPermission: 'denied' }))).toBeNull();
    expect(enableBannerChannel(android({ android: 'blocked' }))).toBeNull();
    expect(enableBannerChannel(android({ android: 'on' }))).toBeNull();
  });

  it('is silent for a week after "Not now", then asks again', () => {
    const at = NOW - 1000;
    expect(enableBannerChannel(web({ dismissedAt: at }))).toBeNull();
    expect(enableBannerChannel(web({ dismissedAt: NOW - ENABLE_BANNER_REOFFER_MS + 1 }))).toBe(null);
    expect(enableBannerChannel(web({ dismissedAt: NOW - ENABLE_BANNER_REOFFER_MS }))).toBe('webpush');
  });

  it('a stamp from the future (clock set back) does not silence it for good', () => {
    expect(enableBannerChannel(web({ dismissedAt: NOW + 10 * ENABLE_BANNER_REOFFER_MS }))).toBe('webpush');
  });
});

describe('dismissal storage', () => {
  it('round-trips and tolerates junk', () => {
    const s = memory();
    expect(readEnableBannerDismissedAt(s)).toBeNull();
    rememberEnableBannerDismissed(s, NOW);
    expect(readEnableBannerDismissedAt(s)).toBe(NOW);
    expect(readEnableBannerDismissedAt(memory({ 'ott.pushBanner.dismissedAt': 'x' }))).toBeNull();
  });

  it('never throws on blocked storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
      removeItem: () => {},
    };
    expect(readEnableBannerDismissedAt(blocked)).toBeNull();
    expect(() => rememberEnableBannerDismissed(blocked, NOW)).not.toThrow();
    expect(readEnableBannerDismissedAt(null)).toBeNull();
  });
});
