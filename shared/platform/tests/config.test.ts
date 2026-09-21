import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const REQUIRED_ENV = {
  DATABASE_URL: 'postgres://localhost/test',
  SUPABASE_URL: 'http://127.0.0.1:54321',
  SUPABASE_JWT_ISSUER: 'http://127.0.0.1:54321/auth/v1',
  AWS_REGION: 'ap-southeast-1',
};

describe('config', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    vi.resetModules();
    process.env = { ...originalEnv };
  });

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('loads a frozen, typed config from valid env vars, defaulting LOG_LEVEL', async () => {
    Object.assign(process.env, REQUIRED_ENV);
    delete process.env.LOG_LEVEL;

    const { config } = await import('../src/config.js');

    expect(config.DATABASE_URL).toBe(REQUIRED_ENV.DATABASE_URL);
    expect(config.SUPABASE_URL).toBe(REQUIRED_ENV.SUPABASE_URL);
    expect(config.SUPABASE_JWT_ISSUER).toBe(REQUIRED_ENV.SUPABASE_JWT_ISSUER);
    expect(config.AWS_REGION).toBe(REQUIRED_ENV.AWS_REGION);
    expect(config.LOG_LEVEL).toBe('info');
    expect(Object.isFrozen(config)).toBe(true);
  });

  it('fails at module load — not on first request — when a required variable is missing', async () => {
    Object.assign(process.env, REQUIRED_ENV);
    delete process.env.DATABASE_URL;

    await expect(import('../src/config.js')).rejects.toThrow();
  });
});
