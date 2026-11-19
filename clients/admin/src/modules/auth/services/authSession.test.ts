// @vitest-environment happy-dom
import type { SupabaseClient } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOCK_CODE, MOCK_GOOGLE_EMAIL, createSupabaseSession } from './authSession';

/** A token shaped like GoTrue's; only `amr` matters to the adapter. */
const tokenWith = (amr: unknown): string => {
  const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64({ amr })}.sig`;
};
const sessionWith = (method: string, email: string | undefined = 'admin@example.com') => ({
  access_token: tokenWith([{ method, timestamp: 1 }]),
  user: { email },
});

const auth = {
  getSession: vi.fn(),
  signOut: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  signInWithOAuth: vi.fn(),
  signInWithPassword: vi.fn(),
  onAuthStateChange: vi.fn(),
};
const adapter = () => createSupabaseSession(() => ({ auth }) as unknown as SupabaseClient);

beforeEach(() => {
  for (const fn of Object.values(auth)) fn.mockReset();
  window.localStorage.clear();
});

describe('inspectSession: which session is Google’s', () => {
  it('no session', async () => {
    auth.getSession.mockResolvedValue({ data: { session: null } });
    expect(await adapter().inspectSession()).toEqual({ status: 'none' });
  });

  it('an OAuth session is reported with the address it vouches for, never as trusted', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionWith('oauth') } });
    expect(await adapter().inspectSession()).toEqual({ status: 'oauth', email: 'admin@example.com' });
  });

  it('the session a code created is trusted, so a reload keeps it', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionWith('otp') } });
    expect(await adapter().inspectSession()).toEqual({ status: 'trusted' });
  });

  it('an OAuth session is never handed out as a bearer token', async () => {
    auth.getSession.mockResolvedValue({ data: { session: sessionWith('oauth') } });
    expect(await adapter().getAccessToken()).toBeNull();
    auth.getSession.mockResolvedValue({ data: { session: sessionWith('otp') } });
    expect(await adapter().getAccessToken()).toEqual(expect.stringContaining('.'));
  });
});

describe('discardSession', () => {
  it('ends this device only: scope local, so no other device is signed out', async () => {
    auth.signOut.mockResolvedValue({ error: null });
    await adapter().discardSession();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
  });

  it('removes the stored session itself when supabase-js could not', async () => {
    window.localStorage.setItem('ott.admin.auth', '{"access_token":"x"}');
    auth.signOut.mockResolvedValue({ error: { message: 'could not read session' } });
    await adapter().discardSession();
    expect(window.localStorage.getItem('ott.admin.auth')).toBeNull();
  });

  it('and when the call throws', async () => {
    window.localStorage.setItem('ott.admin.auth', '{"access_token":"x"}');
    auth.signOut.mockRejectedValue(new Error('offline'));
    await adapter().discardSession();
    expect(window.localStorage.getItem('ott.admin.auth')).toBeNull();
  });
});

describe('the emailed code', () => {
  it('never creates an account', async () => {
    auth.signInWithOtp.mockResolvedValue({ error: null });
    expect(await adapter().requestCode('a@x.test')).toEqual({ ok: true });
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'a@x.test',
      options: { shouldCreateUser: false },
    });
  });

  it('turns a Supabase rate limit into an outcome, with the wait when it names one', async () => {
    auth.signInWithOtp.mockResolvedValue({
      error: { status: 429, message: 'For security purposes, you can only request this after 12 seconds.' },
    });
    expect(await adapter().requestCode('a@x.test')).toEqual({
      ok: false,
      reason: 'rate-limited',
      retryAfterSeconds: 12,
    });
  });

  it('a request that throws is a network failure', async () => {
    auth.signInWithOtp.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await adapter().requestCode('a@x.test')).toEqual({ ok: false, reason: 'network' });
  });

  it('verifies with type email, and says a wrong or expired code is invalid', async () => {
    auth.verifyOtp.mockResolvedValueOnce({ error: null });
    expect(await adapter().verifyCode('a@x.test', '123456')).toEqual({ ok: true });
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'a@x.test', token: '123456', type: 'email' });
    auth.verifyOtp.mockResolvedValueOnce({
      error: { status: 403, message: 'Token has expired or is invalid' },
    });
    expect(await adapter().verifyCode('a@x.test', '000000')).toEqual({ ok: false, reason: 'invalid' });
  });
});

describe('mock mode keeps the Google + code path', () => {
  // The mock is the default export's other branch; import it fresh with the flag on.
  it('Google leaves an unverified session; only the code signs in', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_USE_MOCK_IDENTITY', 'true');
    window.sessionStorage.clear();
    const { authSession } = await import('./authSession');
    expect(await authSession.inspectSession()).toEqual({ status: 'none' });

    await authSession.signInWithGoogle();
    expect(await authSession.inspectSession()).toEqual({ status: 'oauth', email: MOCK_GOOGLE_EMAIL });
    expect(await authSession.getAccessToken()).toBeNull();

    await authSession.discardSession();
    expect(await authSession.inspectSession()).toEqual({ status: 'none' });

    expect(await authSession.verifyCode(MOCK_GOOGLE_EMAIL, '000000')).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await authSession.getAccessToken()).toBeNull();
    expect(await authSession.verifyCode(MOCK_GOOGLE_EMAIL, MOCK_CODE)).toEqual({ ok: true });
    expect(await authSession.getAccessToken()).toBe(`mock:${MOCK_GOOGLE_EMAIL}`);
    expect(await authSession.inspectSession()).toEqual({ status: 'trusted' });
    vi.unstubAllEnvs();
  });
});
