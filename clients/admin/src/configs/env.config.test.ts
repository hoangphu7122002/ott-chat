import { describe, expect, it } from 'vitest';
import { chooseService, readConfig, readFeatureFlags, requireSupabase } from './env.config';

describe('readConfig', () => {
  it('defaults the API to the relative /api/v1', () => {
    expect(readConfig({}).apiBaseUrl).toBe('/api/v1');
    expect(readConfig({ VITE_API_BASE_URL: 'https://x.test/api/v1' }).apiBaseUrl).toBe(
      'https://x.test/api/v1',
    );
  });

  it('treats an empty Supabase var as missing', () => {
    expect(readConfig({ VITE_SUPABASE_URL: '' }).supabaseUrl).toBeUndefined();
  });
});

describe('Google sign-in config (FR-1.2)', () => {
  it('is off unless VITE_GOOGLE_SIGN_IN is exactly "true"', () => {
    expect(readConfig({}).googleSignInEnabled).toBe(false);
    expect(readConfig({ VITE_GOOGLE_SIGN_IN: 'true' }).googleSignInEnabled).toBe(true);
    expect(readConfig({ VITE_GOOGLE_SIGN_IN: 'false' }).googleSignInEnabled).toBe(false);
    expect(readConfig({ VITE_GOOGLE_SIGN_IN: '1' }).googleSignInEnabled).toBe(false);
  });

  it('takes the redirect from VITE_AUTH_REDIRECT_URL, ignoring an empty one', () => {
    expect(readConfig({ VITE_AUTH_REDIRECT_URL: 'https://admin.test' }).authRedirectUrl).toBe(
      'https://admin.test',
    );
    expect(readConfig({ VITE_AUTH_REDIRECT_URL: '' }).authRedirectUrl).not.toBe('');
  });
});

describe('requireSupabase', () => {
  it('throws, naming the vars, when either is missing', () => {
    expect(() => requireSupabase(readConfig({ VITE_SUPABASE_URL: 'http://x' }))).toThrow(
      /VITE_SUPABASE_ANON_KEY/,
    );
  });

  it('returns the pair when both are set', () => {
    const env = { VITE_SUPABASE_URL: 'http://x', VITE_SUPABASE_ANON_KEY: 'k' };
    expect(requireSupabase(readConfig(env))).toEqual({ url: 'http://x', anonKey: 'k' });
  });
});

describe('feature flags and the adapter', () => {
  it('only the string "true" turns a mock on', () => {
    expect(readFeatureFlags({ VITE_USE_MOCK_IDENTITY: 'true' }).USE_MOCK_IDENTITY).toBe(true);
    expect(readFeatureFlags({ VITE_USE_MOCK_IDENTITY: 'false' }).USE_MOCK_IDENTITY).toBe(false);
    expect(readFeatureFlags({}).USE_MOCK_ANALYTICS).toBe(false);
  });

  it('chooseService builds only the chosen implementation', () => {
    const impl = { mock: () => 'mock', real: () => 'real' };
    expect(chooseService(true, impl)).toBe('mock');
    expect(chooseService(false, impl)).toBe('real');
  });
});
