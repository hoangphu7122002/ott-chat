import { describe, expect, it } from 'vitest';
import { readConfig } from '@web/configs/env.config';

describe('readConfig', () => {
  it('defaults apiBaseUrl to the relative /api/v1 (D-96)', () => {
    const config = readConfig({
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'anon-key',
    });

    expect(config.apiBaseUrl).toBe('/api/v1');
  });

  it('uses an explicit VITE_API_BASE_URL when set, e.g. the packaged desktop build', () => {
    const config = readConfig({
      VITE_API_BASE_URL: 'https://api.ott-chat.example/v1',
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'anon-key',
    });

    expect(config.apiBaseUrl).toBe('https://api.ott-chat.example/v1');
    expect(config.authRedirectUrl).toBe('https://api.ott-chat.example');
  });

  it('uses an explicit VITE_AUTH_REDIRECT_URL when set for packaged builds (D-22, D-96)', () => {
    const config = readConfig({
      VITE_API_BASE_URL: 'https://api.ott-chat.example/v1',
      VITE_AUTH_REDIRECT_URL: 'ottchat://auth/callback',
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'anon-key',
    });

    expect(config.authRedirectUrl).toBe('ottchat://auth/callback');
  });

  it('defaults googleSignInEnabled to false and enables it only when VITE_GOOGLE_SIGN_IN is "true" (FR-1.2)', () => {
    const base = {
      VITE_SUPABASE_URL: 'http://127.0.0.1:54321',
      VITE_SUPABASE_ANON_KEY: 'anon-key',
    };

    expect(readConfig(base).googleSignInEnabled).toBe(false);
    expect(readConfig({ ...base, VITE_GOOGLE_SIGN_IN: 'true' }).googleSignInEnabled).toBe(true);
    expect(readConfig({ ...base, VITE_GOOGLE_SIGN_IN: true }).googleSignInEnabled).toBe(true);
    expect(readConfig({ ...base, VITE_GOOGLE_SIGN_IN: 'false' }).googleSignInEnabled).toBe(false);
    expect(readConfig({ ...base, VITE_GOOGLE_SIGN_IN: '1' }).googleSignInEnabled).toBe(false);
    expect(readConfig({ ...base, VITE_GOOGLE_SIGN_IN: '' }).googleSignInEnabled).toBe(false);
  });

  it('throws when VITE_SUPABASE_URL is missing, rather than signing in against nothing', () => {
    expect(() => readConfig({ VITE_SUPABASE_ANON_KEY: 'anon-key' })).toThrow(/VITE_SUPABASE_URL/);
  });

  it('throws when VITE_SUPABASE_ANON_KEY is missing', () => {
    expect(() => readConfig({ VITE_SUPABASE_URL: 'http://127.0.0.1:54321' })).toThrow(
      /VITE_SUPABASE_ANON_KEY/,
    );
  });

  it('reads the Web Push public key (D-191); unset or blank means no Web Push', () => {
    const base = { VITE_SUPABASE_URL: 'http://127.0.0.1:54321', VITE_SUPABASE_ANON_KEY: 'anon-key' };
    expect(readConfig(base).vapidPublicKey).toBeUndefined();
    expect(readConfig({ ...base, VITE_VAPID_PUBLIC_KEY: '' }).vapidPublicKey).toBeUndefined();
    expect(readConfig({ ...base, VITE_VAPID_PUBLIC_KEY: '  ' }).vapidPublicKey).toBeUndefined();
    expect(readConfig({ ...base, VITE_VAPID_PUBLIC_KEY: ' BKey_1 ' }).vapidPublicKey).toBe('BKey_1');
  });
});
