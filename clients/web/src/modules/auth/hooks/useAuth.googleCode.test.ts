// @vitest-environment happy-dom
import { StrictMode, act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TokenStorage } from '@web/modules/auth/services/tokenStorage';
import type { UseAuthResult } from './useAuth';

/**
 * D-155: Google never signs anyone in by itself. The real `useAuth` against a
 * fake Supabase client, asking the questions that matter: is the OAuth session
 * ever a signed-in state or a bearer token, and what do a reload, a rate limit,
 * a wrong code and a cancel do.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type AuthListener = (event: string, session: unknown) => void;
let listeners: AuthListener[] = [];
// What supabase-js has stored: `getSession` reads it, and every new subscriber is told of it (INITIAL_SESSION).
let stored: unknown = null;
const setStored = (session: unknown) => {
  stored = session;
};
const calls: string[] = [];

const auth = {
  getSession: vi.fn(),
  onAuthStateChange: vi.fn(),
  signOut: vi.fn(),
  signInWithOtp: vi.fn(),
  verifyOtp: vi.fn(),
  signInWithPassword: vi.fn(),
  signInWithOAuth: vi.fn(),
  updateUser: vi.fn(),
};
const clearAll = vi.fn();

vi.mock('@web/modules/auth/services/supabaseClient', () => ({
  supabase: { auth },
  authStorage: { clearAll: () => clearAll() },
}));

const { useAuth } = await import('./useAuth');
const { pendingCode } = await import('@web/modules/auth/services/pendingCode');

const tokenWith = (method: string): string => {
  const b64 = (value: unknown) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${b64({ alg: 'HS256' })}.${b64({ amr: [{ method, timestamp: 1 }] })}.sig`;
};
const sessionWith = (method: string, email: string | null = 'an@example.com') => ({
  access_token: tokenWith(method),
  user: {
    id: 'u1',
    email: email ?? undefined,
    user_metadata: { full_name: 'An Nguyen' },
    identities: [{ provider: 'google' }],
  },
});

const tokenStorage: TokenStorage & { set: ReturnType<typeof vi.fn> } = {
  get: () => Promise.resolve(null),
  set: vi.fn(() => Promise.resolve()),
  clear: vi.fn(() => Promise.resolve()),
};

let container: HTMLElement;
let root: Root;
let latest: UseAuthResult;
let history: string[];

function Probe() {
  latest = useAuth(tokenStorage);
  history.push(latest.status);
  return null;
}

const settle = () =>
  act(async () => {
    for (let i = 0; i < 6; i += 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });

const mount = async (strict = false) => {
  await act(async () => {
    root.render(strict ? createElement(StrictMode, null, createElement(Probe)) : createElement(Probe));
  });
  await settle();
};

beforeEach(() => {
  listeners = [];
  calls.length = 0;
  history = [];
  for (const fn of Object.values(auth)) fn.mockReset();
  clearAll.mockReset();
  tokenStorage.set.mockClear();
  window.sessionStorage.clear();
  stored = null;
  auth.getSession.mockImplementation(() => Promise.resolve({ data: { session: stored } }));
  auth.onAuthStateChange.mockImplementation((listener: AuthListener) => {
    listeners.push(listener);
    queueMicrotask(() => {
      if (listeners.includes(listener)) listener('INITIAL_SESSION', stored);
    });
    return {
      data: {
        subscription: {
          unsubscribe: () => {
            listeners = listeners.filter((candidate) => candidate !== listener);
          },
        },
      },
    };
  });
  auth.signOut.mockImplementation(() => {
    calls.push('signOut');
    stored = null; // supabase-js removes the session it was asked to end
    return Promise.resolve({ error: null });
  });
  auth.signInWithOtp.mockImplementation(() => {
    calls.push('signInWithOtp');
    return Promise.resolve({ error: null });
  });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Google returns with a session (D-155)', () => {
  beforeEach(() => {
    setStored(sessionWith('oauth'));
  });

  it('is never signed in: the session is discarded (this device only), a code is requested for an existing account', async () => {
    await mount();
    expect(latest.status).toBe('awaitingCode');
    expect(history).not.toContain('signedIn');
    expect(tokenStorage.set).not.toHaveBeenCalled();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    // The session goes before the code is requested.
    expect(calls).toEqual(['signOut', 'signInWithOtp']);
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'an@example.com',
      options: { shouldCreateUser: false },
    });
    expect(latest).toMatchObject({ status: 'awaitingCode', email: 'an@example.com', error: null });
  });

  it('the same holds when the session arrives as a SIGNED_IN event after load', async () => {
    setStored(null);
    await mount();
    expect(latest.status).toBe('signedOut');
    await act(async () => {
      for (const listener of listeners) listener('SIGNED_IN', sessionWith('oauth'));
    });
    await settle();
    expect(latest.status).toBe('awaitingCode');
    expect(history).not.toContain('signedIn');
    expect(tokenStorage.set).not.toHaveBeenCalled();
    expect(calls).toEqual(['signOut', 'signInWithOtp']);
  });

  it('asks for one code only, though the session is announced twice (a read and INITIAL_SESSION) and React mounts twice', async () => {
    await mount(true);
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
    expect(auth.signOut).toHaveBeenCalledTimes(1);
    expect(latest.status).toBe('awaitingCode');
  });

  it('a late repeat of a session that was already handed off does not ask for a second code', async () => {
    const oauth = sessionWith('oauth');
    await mount();
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
    await act(async () => {
      for (const listener of listeners) listener('INITIAL_SESSION', oauth);
    });
    await settle();
    expect(auth.signInWithOtp).toHaveBeenCalledTimes(1);
  });

  it('the SIGNED_OUT that discarding raises does not throw the code step away', async () => {
    auth.signOut.mockImplementation(() => {
      for (const listener of listeners) listener('SIGNED_OUT', null);
      return Promise.resolve({ error: null });
    });
    await mount();
    expect(latest.status).toBe('awaitingCode');
  });

  it('removes the stored session itself when supabase-js could not', async () => {
    auth.signOut.mockResolvedValue({ error: { message: 'could not read session' } });
    await mount();
    expect(clearAll).toHaveBeenCalled();
    expect(latest.status).toBe('awaitingCode');
  });

  it('records the step so a reload finds it again', async () => {
    await mount();
    expect(pendingCode.read()?.email).toBe('an@example.com');
  });

  it('only the session a correct code creates is signed in', async () => {
    await mount();
    auth.verifyOtp.mockResolvedValue({ error: null });
    await act(async () => void (await latest.verifyEmailOtp('an@example.com', '123456')));
    expect(auth.verifyOtp).toHaveBeenCalledWith({ email: 'an@example.com', token: '123456', type: 'email' });
    // supabase-js announces the new session; its amr says otp.
    await act(async () => {
      for (const listener of listeners) listener('SIGNED_IN', sessionWith('otp'));
    });
    await settle();
    expect(latest.status).toBe('signedIn');
    expect(tokenStorage.set).toHaveBeenCalledTimes(1);
    expect(tokenStorage.set).toHaveBeenCalledWith(tokenWith('otp'));
    expect(pendingCode.read()).toBeNull();
  });

  it('a wrong or expired code keeps the step, with the reason', async () => {
    await mount();
    auth.verifyOtp.mockResolvedValue({ error: { message: 'Token has expired or is invalid', status: 403 } });
    await act(async () => void (await latest.verifyEmailOtp('an@example.com', '000000')));
    expect(latest).toMatchObject({
      status: 'awaitingCode',
      email: 'an@example.com',
      error: 'auth.error.invalidOtp',
    });
    expect(history).not.toContain('signedIn');
  });

  it('a hosted rate limit on the first code leaves the step open, with the reason and a full wait', async () => {
    auth.signInWithOtp.mockResolvedValue({ error: { status: 429, message: 'email rate limit exceeded' } });
    await mount();
    expect(latest).toMatchObject({ status: 'awaitingCode', error: 'auth.google.codeRateLimited' });
    expect(latest.status === 'awaitingCode' && latest.sentAt).toEqual(expect.any(Number));
  });

  it('a code that could not be sent leaves the step open, with the send available at once', async () => {
    auth.signInWithOtp.mockRejectedValue(new TypeError('Failed to fetch'));
    await mount();
    expect(latest).toMatchObject({ status: 'awaitingCode', error: 'auth.error.network', sentAt: null });
  });

  it('a session with no email is refused and ended, not left usable', async () => {
    setStored(sessionWith('oauth', null));
    await mount();
    expect(auth.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
    expect(latest).toMatchObject({ status: 'signedOut', error: 'auth.error.googleFailed' });
  });

  it('a resend goes to Google’s address, never creating an account, and the countdown restarts', async () => {
    await mount();
    auth.signInWithOtp.mockClear();
    let notice: unknown;
    await act(async () => void (notice = await latest.resendGoogleCode()));
    expect(auth.signInWithOtp).toHaveBeenCalledWith({
      email: 'an@example.com',
      options: { shouldCreateUser: false },
    });
    expect(notice).toEqual({ key: 'auth.codeSentNotice' });
    expect(latest).toMatchObject({ status: 'awaitingCode', error: null });
  });

  it('a resend refused for rate limit says so and keeps the step', async () => {
    await mount();
    auth.signInWithOtp.mockResolvedValue({
      error: { status: 429, message: 'you can only request this after 30 seconds.' },
    });
    let notice: unknown = 'unset';
    await act(async () => void (notice = await latest.resendGoogleCode()));
    expect(notice).toBeNull();
    expect(latest).toMatchObject({ status: 'awaitingCode', error: 'auth.google.codeRateLimited' });
    // The wait Supabase named is what is left on the clock: 30 s of the 60.
    const sentAt = latest.status === 'awaitingCode' ? (latest.sentAt ?? 0) : 0;
    expect(Date.now() - sentAt).toBeGreaterThanOrEqual(29_000);
    expect(Date.now() - sentAt).toBeLessThan(31_000);
  });

  it('cancel goes back to signed-out and forgets the step; nothing is signed out because nothing was in', async () => {
    await mount();
    auth.signOut.mockClear();
    act(() => latest.cancelGoogleCode());
    expect(latest).toMatchObject({ status: 'signedOut', error: null });
    expect(pendingCode.read()).toBeNull();
    expect(auth.signOut).not.toHaveBeenCalled();
  });
});

describe('reloading and ordinary sessions', () => {
  it('a reload on the code step restores it from the marker, without sending another code', async () => {
    const startedAt = Date.now() - 5000;
    pendingCode.write({ email: 'an@example.com', startedAt, sentAt: startedAt });
    await mount();
    expect(latest).toMatchObject({
      status: 'awaitingCode',
      email: 'an@example.com',
      sentAt: startedAt,
      error: null,
    });
    expect(auth.signInWithOtp).not.toHaveBeenCalled();
  });

  it('a marker older than a code can live starts over on the landing', async () => {
    const startedAt = Date.now() - 2 * 60 * 60 * 1000;
    pendingCode.write({ email: 'an@example.com', startedAt, sentAt: startedAt });
    await mount();
    expect(latest.status).toBe('signedOut');
  });

  it('a session a code or a password created is trusted: signed in, token mirrored', async () => {
    setStored(sessionWith('otp'));
    await mount();
    expect(latest.status).toBe('signedIn');
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it('signing out forgets an unfinished code step too', async () => {
    pendingCode.write({ email: 'an@example.com', startedAt: Date.now(), sentAt: null });
    await mount();
    await act(async () => void (await latest.signOut()));
    expect(pendingCode.read()).toBeNull();
  });
});
