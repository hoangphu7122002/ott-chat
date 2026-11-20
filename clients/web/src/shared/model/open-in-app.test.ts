import { describe, expect, it } from 'vitest';
import {
  ANDROID_APP_ID,
  buildAndroidIntentUrl,
  hasChosenWeb,
  inviteFromPath,
  rememberPendingInvite,
  rememberWebChoice,
  shouldOfferOpenInApp,
  takePendingInvite,
} from './open-in-app';
import type { KeyValueStorage } from './open-in-app';

const TOKEN = 'AbCdEfGhIjKlMnOpQrStUvWxYz012345';
const CHROME_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36';
const EDGE_WINDOWS =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36 Edg/126.0';
const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Version/17.5 Mobile/15E148 Safari/604.1';
const ANDROID_WEBVIEW =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0 Mobile Safari/537.36';

function memory(throws = false): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  const fail = () => {
    if (throws) throw new Error('blocked');
  };
  return {
    data,
    getItem: (k) => (fail(), data.get(k) ?? null),
    setItem: (k, v) => (fail(), void data.set(k, v)),
    removeItem: (k) => (fail(), void data.delete(k)),
  };
}

describe('shouldOfferOpenInApp', () => {
  it('is true only for an Android phone browser', () => {
    expect(shouldOfferOpenInApp(CHROME_ANDROID, false)).toBe(true);
  });
  it('is false on a desktop, on iOS, in a WebView and in the native shell', () => {
    expect(shouldOfferOpenInApp(EDGE_WINDOWS, false)).toBe(false);
    expect(shouldOfferOpenInApp(IPHONE, false)).toBe(false);
    expect(shouldOfferOpenInApp(ANDROID_WEBVIEW, false)).toBe(false);
    expect(shouldOfferOpenInApp(CHROME_ANDROID, true)).toBe(false);
  });
});

describe('buildAndroidIntentUrl', () => {
  it('names the scheme, the package and the encoded https fallback', () => {
    const page = `https://chat.phufamily.com/join/${TOKEN}`;
    expect(buildAndroidIntentUrl({ kind: 'group', token: TOKEN }, page)).toBe(
      `intent://join/${TOKEN}#Intent;scheme=ottchat;package=${ANDROID_APP_ID};` +
        `S.browser_fallback_url=${encodeURIComponent(page)};end`,
    );
  });
  it('uses add/ for a friend link', () => {
    expect(
      buildAndroidIntentUrl({ kind: 'friend', token: TOKEN }, 'https://x.test/').startsWith(
        `intent://add/${TOKEN}#`,
      ),
    ).toBe(true);
  });
});

describe('inviteFromPath', () => {
  it('reads an invite path and nothing else', () => {
    expect(inviteFromPath(`/add/${TOKEN}`)).toEqual({ kind: 'friend', token: TOKEN });
    expect(inviteFromPath(`/join/${TOKEN}/`)).toEqual({ kind: 'group', token: TOKEN });
    expect(inviteFromPath('/')).toBeNull();
    expect(inviteFromPath(`add/${TOKEN}`)).toBeNull();
    expect(inviteFromPath('//evil.test/add/x')).toBeNull();
  });
});

describe('web choice', () => {
  it('is remembered, and a blocked storage never throws', () => {
    const s = memory();
    expect(hasChosenWeb(s)).toBe(false);
    rememberWebChoice(s);
    expect(hasChosenWeb(s)).toBe(true);
    expect(hasChosenWeb(memory(true))).toBe(false);
    expect(() => rememberWebChoice(memory(true))).not.toThrow();
    expect(hasChosenWeb(null)).toBe(false);
  });
});

describe('pending invite', () => {
  it('is parked, returned once, then gone', () => {
    const s = memory();
    rememberPendingInvite(s, `/join/${TOKEN}`);
    expect(takePendingInvite(s)).toBe(`/join/${TOKEN}`);
    expect(takePendingInvite(s)).toBeNull();
  });
  it('refuses a path that is not an invite', () => {
    const s = memory();
    rememberPendingInvite(s, '/c/abc');
    rememberPendingInvite(s, 'https://evil.test/join/' + TOKEN);
    expect(s.data.size).toBe(0);
  });
  it('re-validates what it reads back, so a tampered value is dropped', () => {
    const s = memory();
    s.setItem('ott.pendingInvite', 'https://evil.test/');
    expect(takePendingInvite(s)).toBeNull();
    expect(s.data.size).toBe(0);
  });
  it('survives a blocked storage', () => {
    expect(() => rememberPendingInvite(memory(true), `/add/${TOKEN}`)).not.toThrow();
    expect(takePendingInvite(memory(true))).toBeNull();
    expect(takePendingInvite(null)).toBeNull();
  });
});
