// @vitest-environment happy-dom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdminMeDto } from '@identity/contract/api/admin';
import type { ApiResult } from '@admin/api/errors';
import type { AuthSession } from './services/authSession';

/**
 * D-155: Google never signs anyone in by itself. These run the real provider
 * against a fake session service and a fake `/admin/me`, and ask the questions
 * that matter: is the OAuth session ever allowed to reach the guard, and what
 * does a reload, a rate limit, a wrong code and a cancel do.
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const calls: string[] = [];
const session = {
  signIn: vi.fn<AuthSession['signIn']>(),
  signInWithGoogle: vi.fn<AuthSession['signInWithGoogle']>(),
  requestCode: vi.fn<AuthSession['requestCode']>(),
  verifyCode: vi.fn<AuthSession['verifyCode']>(),
  inspectSession: vi.fn<AuthSession['inspectSession']>(),
  discardSession: vi.fn<AuthSession['discardSession']>(),
  getUserEmail: vi.fn<AuthSession['getUserEmail']>(),
  signOut: vi.fn<AuthSession['signOut']>(),
  getAccessToken: vi.fn<AuthSession['getAccessToken']>(),
  onSignedOut: vi.fn<AuthSession['onSignedOut']>(),
};
const getMe = vi.fn<() => Promise<ApiResult<AdminMeDto>>>();
let signedOutListener: () => void = () => undefined;

vi.mock('./services/authSession', () => ({ authSession: session }));
vi.mock('./services/adminService', () => ({ adminService: { getMe: () => getMe() } }));

const { AuthProvider, useAuth } = await import('./AuthProvider');
const { pendingCode } = await import('./services/pendingCode');

const me: AdminMeDto = {
  userId: 'u1',
  email: 'admin@example.com',
  displayName: 'Admin',
  roles: ['admin'],
  permissions: ['admin.access'],
  manageableRoles: [],
};

let container: HTMLElement;
let root: Root;
let latest: ReturnType<typeof useAuth>;

function Probe() {
  latest = useAuth();
  return null;
}

const mount = async () => {
  await act(async () => {
    root.render(
      createElement(QueryClientProvider, {
        client: new QueryClient(),
        children: createElement(AuthProvider, { children: createElement(Probe) }),
      }),
    );
  });
  await act(async () => void (await Promise.resolve()));
};

beforeEach(() => {
  calls.length = 0;
  for (const fn of Object.values(session)) fn.mockReset();
  getMe.mockReset();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  session.inspectSession.mockResolvedValue({ status: 'none' });
  session.discardSession.mockImplementation(() => {
    calls.push('discard');
    return Promise.resolve();
  });
  session.requestCode.mockImplementation(() => {
    calls.push('requestCode');
    return Promise.resolve({ ok: true });
  });
  session.getUserEmail.mockResolvedValue('admin@example.com');
  session.signOut.mockResolvedValue(undefined);
  session.onSignedOut.mockImplementation((listener) => {
    signedOutListener = listener;
    return () => undefined;
  });
  getMe.mockResolvedValue({ ok: true, value: me });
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
    session.inspectSession.mockResolvedValue({ status: 'oauth', email: 'admin@example.com' });
  });

  it('is not signed in: the session is discarded, a code is requested, and /admin/me is never asked', async () => {
    await mount();
    expect(latest.state.status).toBe('awaiting-code');
    expect(getMe).not.toHaveBeenCalled();
    expect(session.getAccessToken).not.toHaveBeenCalled();
    // The session goes before the code is requested: it is never usable while a code is pending.
    expect(calls).toEqual(['discard', 'requestCode']);
    expect(session.requestCode).toHaveBeenCalledWith('admin@example.com');
  });

  it('records where the person is, so a reload finds the code step again', async () => {
    await mount();
    expect(pendingCode.read()?.email).toBe('admin@example.com');
    expect(latest.state).toMatchObject({ status: 'awaiting-code', email: 'admin@example.com', notice: null });
    expect(latest.state.status === 'awaiting-code' && latest.state.sentAt).toEqual(expect.any(Number));
  });

  it('only the session a correct code creates reaches the guard', async () => {
    session.verifyCode.mockResolvedValue({ ok: true });
    await mount();
    await act(async () => void (await latest.verifyCode('admin@example.com', '123456')));
    expect(session.verifyCode).toHaveBeenCalledWith('admin@example.com', '123456');
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(latest.state.status).toBe('admin');
    expect(pendingCode.read()).toBeNull();
  });

  it('a wrong code changes nothing: still waiting, still not asking /admin/me', async () => {
    session.verifyCode.mockResolvedValue({ ok: false, reason: 'invalid' });
    await mount();
    let outcome: unknown;
    await act(async () => void (outcome = await latest.verifyCode('admin@example.com', '000000')));
    expect(outcome).toEqual({ ok: false, reason: 'invalid' });
    expect(latest.state.status).toBe('awaiting-code');
    expect(getMe).not.toHaveBeenCalled();
  });

  it('an account that is not an admin gets the refusal screen after the code, naming the email', async () => {
    session.verifyCode.mockResolvedValue({ ok: true });
    getMe.mockResolvedValue({ ok: false, error: { code: 'FORBIDDEN', message: 'no', status: 403 } });
    await mount();
    await act(async () => void (await latest.verifyCode('admin@example.com', '123456')));
    expect(latest.state).toEqual({ status: 'not-admin', email: 'admin@example.com' });
  });

  it('asks for exactly one code even when React mounts twice (StrictMode)', async () => {
    const { StrictMode } = await import('react');
    await act(async () => {
      root.render(
        createElement(StrictMode, {
          children: createElement(QueryClientProvider, {
            client: new QueryClient(),
            children: createElement(AuthProvider, { children: createElement(Probe) }),
          }),
        }),
      );
    });
    await act(async () => void (await Promise.resolve()));
    expect(session.requestCode).toHaveBeenCalledTimes(1);
    expect(session.discardSession).toHaveBeenCalledTimes(1);
  });

  it('ignores the sign-out that discarding the session raises', async () => {
    session.discardSession.mockImplementation(() => {
      signedOutListener();
      return Promise.resolve();
    });
    await mount();
    expect(latest.state.status).toBe('awaiting-code');
  });

  it('a hosted rate limit on the first code leaves the step open, with the reason and a full wait', async () => {
    session.requestCode.mockResolvedValue({ ok: false, reason: 'rate-limited' });
    await mount();
    expect(latest.state).toMatchObject({ status: 'awaiting-code', notice: 'rate-limited' });
    expect(latest.state.status === 'awaiting-code' && latest.state.sentAt).toEqual(expect.any(Number));
  });

  it('a code that could not be sent leaves the step open with the send available at once', async () => {
    session.requestCode.mockResolvedValue({ ok: false, reason: 'network' });
    await mount();
    expect(latest.state).toMatchObject({ status: 'awaiting-code', notice: 'network', sentAt: null });
  });

  it('a session with no email at all is refused, not left usable', async () => {
    session.inspectSession.mockResolvedValue({ status: 'oauth', email: null });
    await mount();
    expect(session.discardSession).toHaveBeenCalled();
    expect(session.requestCode).not.toHaveBeenCalled();
    expect(latest.state).toEqual({ status: 'signed-out', reason: 'oauth-failed' });
  });

  it('a resend while waiting updates the step and the marker; a rate limit shows as a notice', async () => {
    await mount();
    session.requestCode.mockResolvedValueOnce({ ok: false, reason: 'rate-limited', retryAfterSeconds: 30 });
    await act(async () => void (await latest.requestCode('admin@example.com')));
    expect(latest.state).toMatchObject({ status: 'awaiting-code', notice: 'rate-limited' });
    const sentAt = latest.state.status === 'awaiting-code' ? latest.state.sentAt : null;
    expect(pendingCode.read()?.sentAt).toBe(sentAt);
  });

  it('cancel goes back to signed-out and forgets the step; nothing is signed out because nothing was in', async () => {
    await mount();
    act(() => latest.cancelGoogleCode());
    expect(latest.state).toEqual({ status: 'signed-out' });
    expect(pendingCode.read()).toBeNull();
    expect(session.signOut).not.toHaveBeenCalled();
  });
});

describe('reloading', () => {
  it('on the code step restores it from the marker, without sending another code', async () => {
    const startedAt = Date.now() - 5000;
    pendingCode.write({ email: 'admin@example.com', startedAt, sentAt: startedAt });
    await mount();
    expect(latest.state).toEqual({
      status: 'awaiting-code',
      email: 'admin@example.com',
      sentAt: startedAt,
      notice: null,
    });
    expect(session.requestCode).not.toHaveBeenCalled();
  });

  it('a marker older than a code can live starts over on the landing', async () => {
    const startedAt = Date.now() - 2 * 60 * 60 * 1000;
    pendingCode.write({ email: 'admin@example.com', startedAt, sentAt: startedAt });
    await mount();
    expect(latest.state).toEqual({ status: 'signed-out' });
    expect(pendingCode.read()).toBeNull();
  });

  it('a session that came from a code or a password is trusted and goes to the guard', async () => {
    session.inspectSession.mockResolvedValue({ status: 'trusted' });
    await mount();
    expect(getMe).toHaveBeenCalledTimes(1);
    expect(latest.state.status).toBe('admin');
  });

  it('a failed return from Google (error in the URL) shows the failure, not a stale code step', async () => {
    window.history.replaceState(null, '', '/#error=access_denied&error_description=nope');
    pendingCode.write({ email: 'admin@example.com', startedAt: Date.now(), sentAt: Date.now() });
    await mount();
    expect(latest.state).toEqual({ status: 'signed-out', reason: 'oauth-failed' });
  });
});

describe('signing out', () => {
  it('forgets an unfinished code step too', async () => {
    session.inspectSession.mockResolvedValue({ status: 'trusted' });
    await mount();
    pendingCode.write({ email: 'x@example.com', startedAt: Date.now(), sentAt: null });
    await act(async () => void (await latest.signOut()));
    expect(pendingCode.read()).toBeNull();
    expect(latest.state).toEqual({ status: 'signed-out' });
  });
});
