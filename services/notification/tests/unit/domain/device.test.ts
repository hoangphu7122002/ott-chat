import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  APP_VERSION_MAX_LENGTH,
  createDeviceRegistration,
  createDeviceToken,
  createPushEndpoint,
  ENDPOINT_MAX_LENGTH,
  TOKEN_MAX_LENGTH,
  USER_AGENT_MAX_LENGTH,
  webPushDeviceKey,
} from '@notification/domain/device.js';

const TOKEN = 'fGx3k:APA91bH-realistic_looking.token0123456789';

describe('createDeviceToken', () => {
  it('accepts an FCM-shaped token', () => {
    expect(createDeviceToken(TOKEN).ok).toBe(true);
  });

  it.each([
    ['empty', ''],
    ['too short', 'abc'],
    ['too long', 'a'.repeat(TOKEN_MAX_LENGTH + 1)],
    ['a space', `${TOKEN} x`],
    ['a slash (it travels in a URL path)', `${TOKEN}/x`],
    ['a newline', `${TOKEN}\n`],
  ])('refuses a token that is %s', (_name, raw) => {
    const result = createDeviceToken(raw);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
  });
});

describe('createDeviceRegistration', () => {
  it('keeps token and platform; a missing or blank appVersion is null', () => {
    const result = createDeviceRegistration({ token: TOKEN, platform: 'android', appVersion: '  ' });
    expect(result).toEqual({
      ok: true,
      value: { provider: 'fcm', token: TOKEN, platform: 'android', appVersion: null, webPush: null },
    });
  });

  it('trims a version', () => {
    const result = createDeviceRegistration({ token: TOKEN, platform: 'android', appVersion: ' 1.4 ' });
    expect(result.ok && result.value.appVersion).toBe('1.4');
  });

  it('refuses a platform that is not android (iOS is the PWA, D-189)', () => {
    expect(createDeviceRegistration({ token: TOKEN, platform: 'ios' }).ok).toBe(false);
  });

  it('refuses a version longer than the limit', () => {
    const appVersion = 'v'.repeat(APP_VERSION_MAX_LENGTH + 1);
    expect(createDeviceRegistration({ token: TOKEN, platform: 'android', appVersion }).ok).toBe(false);
  });
});

// ---- Web Push (FR-8.6, D-191) -------------------------------------------------------------------

const P256DH = Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url');
const AUTH = Buffer.alloc(16, 9).toString('base64url');
const webPush = (endpoint: string, keys = { p256dh: P256DH, auth: AUTH }) => ({
  provider: 'webpush',
  subscription: { endpoint, keys },
});

describe('createPushEndpoint — the SSRF allow-list', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/QGxyz',
    'https://wns2-par02p.notify.windows.com/w/?token=abc',
  ])('accepts %s', (endpoint) => {
    expect(createPushEndpoint(endpoint).ok).toBe(true);
  });

  it.each([
    ['plain http', 'http://fcm.googleapis.com/fcm/send/abc'],
    ['an unknown host', 'https://evil.example.com/push'],
    ['a look-alike suffix', 'https://fcm.googleapis.com.evil.example/x'],
    ['a look-alike prefix on apple', 'https://push.apple.com.evil.example/x'],
    ['an allowed name inside the path', 'https://evil.example.com/web.push.apple.com'],
    ['credentials in the URL', 'https://user:pw@fcm.googleapis.com/x'],
    ['credentials that hide the host', 'https://fcm.googleapis.com@evil.example.com/x'],
    ['a non-default port', 'https://fcm.googleapis.com:8443/x'],
    ['a loopback address', 'https://127.0.0.1/x'],
    ['the cloud metadata address', 'https://169.254.169.254/latest/meta-data'],
    ['localhost', 'https://localhost/x'],
    ['an IPv6 literal', 'https://[::1]/x'],
    ['not a URL', 'fcm.googleapis.com/fcm/send/abc'],
    ['another scheme', 'file:///etc/passwd'],
    ['empty', ''],
    ['an enormous URL', `https://fcm.googleapis.com/${'a'.repeat(ENDPOINT_MAX_LENGTH)}`],
  ])('refuses %s', (_name, endpoint) => {
    const result = createPushEndpoint(endpoint);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INVALID');
  });
});

describe('createDeviceRegistration for Web Push', () => {
  const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';

  it('takes the subscription as the browser gives it; the token is the endpoint hash, the platform web', () => {
    const result = createDeviceRegistration({ ...webPush(endpoint), userAgent: ' Mozilla/5.0\n(iPhone) ' });

    expect(result).toEqual({
      ok: true,
      value: {
        provider: 'webpush',
        token: webPushDeviceKey(endpoint),
        platform: 'web',
        appVersion: null,
        webPush: { endpoint, p256dh: P256DH, auth: AUTH, userAgent: 'Mozilla/5.0 (iPhone)' },
      },
    });
  });

  it('the handle is the lowercase hex SHA-256 of the endpoint, which createDeviceToken accepts', () => {
    const key = webPushDeviceKey(endpoint);
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).toBe(createHash('sha256').update(endpoint).digest('hex'));
    expect(createDeviceToken(key).ok).toBe(true);
  });

  it('ignores a token the client sends: the server derives it', () => {
    const result = createDeviceRegistration({ ...webPush(endpoint), token: TOKEN, platform: 'android' });
    expect(result.ok && result.value.token).toBe(webPushDeviceKey(endpoint));
    expect(result.ok && result.value.platform).toBe('web');
  });

  it('bounds the user agent and treats a blank one as none', () => {
    const long = createDeviceRegistration({ ...webPush(endpoint), userAgent: 'x'.repeat(5000) });
    expect(long.ok && long.value.webPush?.userAgent?.length).toBe(USER_AGENT_MAX_LENGTH);
    const blank = createDeviceRegistration({ ...webPush(endpoint), userAgent: '   ' });
    expect(blank.ok && blank.value.webPush?.userAgent).toBeNull();
  });

  it.each([
    ['no subscription', { provider: 'webpush' }],
    ['a p256dh of the wrong length', webPush(endpoint, { p256dh: 'AAAA', auth: AUTH })],
    [
      'a compressed p256dh point',
      webPush(endpoint, {
        p256dh: Buffer.concat([Buffer.from([2]), Buffer.alloc(64)]).toString('base64url'),
        auth: AUTH,
      }),
    ],
    ['an auth of the wrong length', webPush(endpoint, { p256dh: P256DH, auth: 'AAAA' })],
    ['keys that are not base64url', webPush(endpoint, { p256dh: 'not base64!', auth: AUTH })],
    ['a disallowed endpoint', webPush('https://evil.example.com/x')],
    ['an unknown provider', { provider: 'carrier-pigeon', token: TOKEN, platform: 'android' }],
  ])('refuses %s', (_name, raw) => {
    expect(createDeviceRegistration(raw).ok).toBe(false);
  });

  it('an FCM registration may not claim to be a web device', () => {
    expect(createDeviceRegistration({ provider: 'fcm', token: TOKEN, platform: 'web' }).ok).toBe(false);
  });
});
