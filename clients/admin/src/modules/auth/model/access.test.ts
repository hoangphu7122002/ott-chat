import { describe, expect, it, vi } from 'vitest';
import type { AdminMeDto } from '@identity/contract/api/admin';
import type { ApiResult } from '@admin/api/errors';
import { canSubmitAdminSignIn, checkAccess, classifyAdminMe, isValidAdminEmail } from './access';

const me: AdminMeDto = { userId: 'u1', email: 'a@x.test', displayName: 'A' };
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
