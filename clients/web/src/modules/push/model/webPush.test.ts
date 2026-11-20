// Run: pnpm exec vitest run --config vitest.unit.config.ts clients/web/src/modules/push
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  bytesToBase64Url,
  bytesToHex,
  endpointKey,
  subscriptionRequest,
  urlBase64ToUint8Array,
  webPushSupport,
  webPushView,
} from '@web/modules/push/model/webPush';
import type { WebPushEnv } from '@web/modules/push/model/webPush';

const IPHONE_SAFARI =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';
const DESKTOP_CHROME =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';
const KEY = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4';

const env = (over: Partial<WebPushEnv> = {}): WebPushEnv => ({
  native: false,
  userAgent: DESKTOP_CHROME,
  maxTouchPoints: 0,
  standalone: false,
  hasServiceWorker: true,
  hasPushManager: true,
  hasNotification: true,
  permission: 'default',
  ...over,
});

describe('webPushSupport (D-191)', () => {
  it('desktop Chrome with the key: ready, and the permission is still to be asked', () => {
    expect(webPushSupport(env(), KEY)).toBe('ready');
  });

  it('is hidden in the native Android app: it keeps FCM', () => {
    expect(webPushSupport(env({ native: true }), KEY)).toBe('hidden');
  });

  it('is hidden in a build without the VAPID key', () => {
    expect(webPushSupport(env(), undefined)).toBe('hidden');
    expect(webPushSupport(env(), '')).toBe('hidden');
  });

  it('on an iPhone tab (Safari, not on the Home Screen): needs-install, whatever the API says', () => {
    const tab = env({ userAgent: IPHONE_SAFARI, hasPushManager: false });
    expect(webPushSupport(tab, KEY)).toBe('needs-install');
  });

  it('on an iPad that calls itself a Mac, in a tab: needs-install', () => {
    const ipad = env({ userAgent: DESKTOP_CHROME, maxTouchPoints: 5 });
    expect(webPushSupport(ipad, KEY)).toBe('needs-install');
  });

  it('on the iPhone Home Screen (standalone): ready', () => {
    expect(webPushSupport(env({ userAgent: IPHONE_SAFARI, standalone: true }), KEY)).toBe('ready');
  });

  it('is hidden where the browser has no service worker, no PushManager or no Notification', () => {
    expect(webPushSupport(env({ hasServiceWorker: false }), KEY)).toBe('hidden');
    expect(webPushSupport(env({ hasPushManager: false }), KEY)).toBe('hidden');
    expect(webPushSupport(env({ hasNotification: false, permission: undefined }), KEY)).toBe('hidden');
  });

  it('a refusal in the browser is denied; granted is ready', () => {
    expect(webPushSupport(env({ permission: 'denied' }), KEY)).toBe('denied');
    expect(webPushSupport(env({ permission: 'granted' }), KEY)).toBe('ready');
  });
});

describe('webPushView', () => {
  it.each([
    ['hidden', null, false, 'hidden'],
    ['needs-install', null, false, 'needs-install'],
    ['denied', true, false, 'denied'],
    ['ready', null, false, 'loading'],
    ['ready', true, false, 'on'],
    ['ready', false, false, 'off'],
    ['ready', false, true, 'failed'],
    ['ready', true, true, 'on'],
  ] as const)('%s, subscribed=%s, failed=%s → %s', (support, subscribed, failed, expected) => {
    expect(webPushView({ support, subscribed, failed })).toBe(expected);
  });
});

describe('encodings', () => {
  it('base64url of a VAPID key decodes to the 65-byte uncompressed point and back', () => {
    const bytes = urlBase64ToUint8Array(KEY);
    expect(bytes).toHaveLength(65);
    expect(bytes[0]).toBe(4);
    expect(bytesToBase64Url(bytes)).toBe(KEY);
  });

  it('bytesToBase64Url has no padding and uses the URL alphabet', () => {
    expect(bytesToBase64Url(new Uint8Array([251, 255, 254, 1]))).toBe('-__-AQ');
  });

  it('bytesToHex is lowercase and two digits per byte', () => {
    expect(bytesToHex(new Uint8Array([0, 10, 255]))).toBe('000aff');
  });

  it('endpointKey is the hex SHA-256 of the endpoint, exactly what the server derives', async () => {
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    const digest = async (data: Uint8Array<ArrayBuffer>) =>
      new Uint8Array(createHash('sha256').update(data).digest()).buffer;
    const key = await endpointKey(endpoint, digest);
    expect(key).toBe(createHash('sha256').update(endpoint).digest('hex'));
    expect(key).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('subscriptionRequest', () => {
  const buffer = (...bytes: number[]) => new Uint8Array(bytes).buffer;

  it('is the server’s webpush request: endpoint, base64url keys, user agent', () => {
    const request = subscriptionRequest(
      {
        endpoint: 'https://web.push.apple.com/Q1',
        getKey: (name) => (name === 'p256dh' ? buffer(4, 251, 255) : buffer(1, 2, 3)),
      },
      'UA',
    );
    expect(request).toEqual({
      provider: 'webpush',
      subscription: { endpoint: 'https://web.push.apple.com/Q1', keys: { p256dh: 'BPv_', auth: 'AQID' } },
      userAgent: 'UA',
    });
  });

  it('is null when the browser gave no keys: such a subscription cannot receive an encrypted message', () => {
    expect(subscriptionRequest({ endpoint: 'https://x', getKey: () => null }, 'UA')).toBeNull();
  });

  it('bounds a long user agent', () => {
    const request = subscriptionRequest({ endpoint: 'https://x', getKey: () => buffer(1) }, 'x'.repeat(1000));
    expect(request?.userAgent).toHaveLength(300);
  });
});
