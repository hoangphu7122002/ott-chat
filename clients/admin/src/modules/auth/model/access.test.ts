import { describe, expect, it, vi } from 'vitest';
import type { AdminMeDto } from '@identity/contract/api/admin';
import type { ApiResult } from '@admin/api/errors';
import {
  can,
  canSubmitAdminSignIn,
  checkAccess,
  classifyAdminMe,
  isValidAdminEmail,
  screenFor,
  sectionsFor,
  type AuthState,
} from './access';

const me: AdminMeDto = {
  userId: 'u1',
  email: 'a@x.test',
  displayName: 'A',
  roles: ['admin'],
  permissions: ['admin.access', 'roles.view'],
  manageableRoles: [],
};
const failed = (status?: number): ApiResult<AdminMeDto> => ({
  ok: false,
  error: { code: 'X', message: 'm', ...(status === undefined ? {} : { status }) },
});

describe('classifyAdminMe', () => {
  it('200 → the app', () => {
    expect(classifyAdminMe({ ok: true, value: me })).toEqual({ status: 'admin', me });
  });

  it('403 → the not-an-admin state', () => {
    expect(classifyAdminMe(failed(403))).toEqual({ status: 'not-admin' });
  });

  it('401 → back to sign-in', () => {
    expect(classifyAdminMe(failed(401))).toEqual({ status: 'signed-out', reason: 'expired' });
  });

  it('a 500, or no response at all, is a retryable error, not a verdict on the account', () => {
    expect(classifyAdminMe(failed(500))).toEqual({ status: 'error' });
    expect(classifyAdminMe(failed())).toEqual({ status: 'error' });
  });
});

describe('screenFor', () => {
  const states: AuthState[] = [
    { status: 'restoring' },
    { status: 'checking' },
    { status: 'signed-out' },
    { status: 'signed-out', reason: 'expired' },
    { status: 'signed-out', reason: 'oauth-failed' },
    { status: 'awaiting-code', email: 'a@x.test', sentAt: 1, notice: null },
    { status: 'not-admin' },
    { status: 'not-admin', email: 'a@x.test' },
    { status: 'error' },
    { status: 'admin', me },
  ];

  it('only an answered 200 (status admin) draws the app', () => {
    expect(states.filter((s) => screenFor(s) === 'app').map((s) => s.status)).toEqual(['admin']);
  });

  it('draws the waiting screen until /admin/me has answered', () => {
    expect(screenFor({ status: 'restoring' })).toBe('checking');
    expect(screenFor({ status: 'checking' })).toBe('checking');
  });

  it('waiting for the code after Google draws the sign-in page, never the app', () => {
    expect(screenFor({ status: 'awaiting-code', email: 'a@x.test', sentAt: null, notice: null })).toBe(
      'sign-in',
    );
  });

  it('a signed-in non-admin gets the refusal screen, never the app', () => {
    expect(screenFor({ status: 'not-admin', email: 'a@x.test' })).toBe('not-admin');
  });

  it('a 200 that does not list admin.access is refused too: the guard reads permissions, not roles (D-161)', () => {
    expect(screenFor({ status: 'admin', me: { ...me, permissions: ['roles.view'] } })).toBe('not-admin');
    expect(screenFor({ status: 'admin', me: { ...me, roles: ['superadmin'], permissions: [] } })).toBe(
      'not-admin',
    );
  });
});

describe('sectionsFor (D-161)', () => {
  it('shows a section only with its permission', () => {
    expect(sectionsFor({ permissions: ['admin.access', 'roles.view'] })).toEqual(['admins']);
    expect(
      sectionsFor({ permissions: ['stats.view', 'accounts.view', 'moderation.review', 'roles.view'] }),
    ).toEqual(['dashboard', 'users', 'accounts', 'moderation', 'bannedTerms', 'admins']);
    expect(sectionsFor({ permissions: [] })).toEqual([]);
  });
});

describe('can (D-161)', () => {
  it('answers from the permissions /admin/me listed, never from role names', () => {
    expect(can(me, 'roles.view')).toBe(true);
    expect(can(me, 'roles.manage')).toBe(false);
    expect(can({ permissions: ['roles.manage'] }, 'roles.manage')).toBe(true);
  });
});

describe('checkAccess', () => {
  it('a 403 keeps the session, so the person can see the screen and sign out', async () => {
    const endSession = vi.fn(() => Promise.resolve());
    const state = await checkAccess(() => Promise.resolve(failed(403)), endSession);
    expect(state.status).toBe('not-admin');
    expect(endSession).not.toHaveBeenCalled();
  });

  it('a 401 ends the local session before reporting signed-out', async () => {
    const endSession = vi.fn(() => Promise.resolve());
    const state = await checkAccess(() => Promise.resolve(failed(401)), endSession);
    expect(state.status).toBe('signed-out');
    expect(endSession).toHaveBeenCalledTimes(1);
  });

  it('a 200 does not touch the session', async () => {
    const endSession = vi.fn(() => Promise.resolve());
    expect((await checkAccess(() => Promise.resolve({ ok: true, value: me }), endSession)).status).toBe(
      'admin',
    );
    expect(endSession).not.toHaveBeenCalled();
  });
});

describe('admin sign-in validators', () => {
  it('validates email format and non-empty password', () => {
    expect(isValidAdminEmail('an@example.com')).toBe(true);
    expect(isValidAdminEmail('not-an-email')).toBe(false);
    expect(canSubmitAdminSignIn('an@example.com', 'pw')).toBe(true);
    expect(canSubmitAdminSignIn('an@example.com', '')).toBe(false);
    expect(canSubmitAdminSignIn('bad', 'pw')).toBe(false);
  });
});
