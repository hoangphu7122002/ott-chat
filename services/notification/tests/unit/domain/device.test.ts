import { describe, expect, it } from 'vitest';
import {
  APP_VERSION_MAX_LENGTH,
  createDeviceRegistration,
  createDeviceToken,
  TOKEN_MAX_LENGTH,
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
    expect(result).toEqual({ ok: true, value: { token: TOKEN, platform: 'android', appVersion: null } });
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
