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
  });

  it('throws when VITE_SUPABASE_URL is missing, rather than signing in against nothing', () => {
    expect(() => readConfig({ VITE_SUPABASE_ANON_KEY: 'anon-key' })).toThrow(/VITE_SUPABASE_URL/);
  });

  it('throws when VITE_SUPABASE_ANON_KEY is missing', () => {
    expect(() => readConfig({ VITE_SUPABASE_URL: 'http://127.0.0.1:54321' })).toThrow(
      /VITE_SUPABASE_ANON_KEY/,
    );
  });
});
