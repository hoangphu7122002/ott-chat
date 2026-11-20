import { describe, expect, it } from 'vitest';
import {
  classifyPasswordResetError,
  classifySetPasswordError,
  validateReauthCodeForm,
} from './passwordFlows';
import { validateNewPasswordForm } from './rules';

describe('classifyPasswordResetError (FR-1.2, FR-1.7: never says whether the address has an account)', () => {
  it('no error is sent', () => {
    expect(classifyPasswordResetError(null)).toEqual({ kind: 'sent' });
  });

  it('HTTP 429 and the rate-limit codes are rateLimited, whatever the words', () => {
    expect(classifyPasswordResetError({ message: 'x', status: 429 })).toEqual({ kind: 'rateLimited' });
    expect(classifyPasswordResetError({ message: 'x', code: 'over_email_send_rate_limit' })).toEqual({
      kind: 'rateLimited',
    });
    expect(classifyPasswordResetError({ message: 'x', code: 'over_request_rate_limit' })).toEqual({
      kind: 'rateLimited',
    });
    expect(
      classifyPasswordResetError({
        message: 'For security purposes, you can only request this after 42 seconds.',
      }),
    ).toEqual({ kind: 'rateLimited' });
  });

  it('a lost connection is failed, with its own sentence', () => {
    expect(classifyPasswordResetError({ message: 'Failed to fetch' })).toEqual({
      kind: 'failed',
      errorKey: 'auth.error.network',
    });
  });

  it('every other answer, including one that would reveal the address, is sent', () => {
    for (const message of ['User not found', 'Unable to validate email address: invalid format', 'boom']) {
      expect(classifyPasswordResetError({ message, status: 400 })).toEqual({ kind: 'sent' });
    }
  });
});

describe('classifySetPasswordError (FR-1.4: a first password, signed in)', () => {
  it('no error is done', () => {
    expect(classifySetPasswordError(null, false)).toEqual({ kind: 'done' });
  });

  it('reauthentication_needed asks for the emailed code', () => {
    expect(
      classifySetPasswordError(
        { message: 'Password update requires reauthentication', code: 'reauthentication_needed' },
        false,
      ),
    ).toEqual({ kind: 'needsCode' });
    expect(classifySetPasswordError({ message: 'Reauthentication needed' }, false)).toEqual({
      kind: 'needsCode',
    });
  });

  it('asking again after a code was sent means the code was wrong, never a second code request', () => {
    const invalid = { kind: 'failed', failure: { key: 'profile.error.codeInvalid' } };
    expect(classifySetPasswordError({ message: 'x', code: 'reauthentication_needed' }, true)).toEqual(
      invalid,
    );
    expect(classifySetPasswordError({ message: 'Reauthentication needed' }, true)).toEqual(invalid);
    expect(classifySetPasswordError({ message: 'x', code: 'reauthentication_not_valid' }, true)).toEqual(
      invalid,
    );
  });

  it('a leaked or weak password has its own sentence, under the new-password field', () => {
    expect(
      classifySetPasswordError({ message: 'Password is known to be weak', code: 'weak_password' }, false),
    ).toEqual({
      kind: 'failed',
      failure: { key: 'profile.error.passwordWeak' },
    });
  });

  it('offline and rate limits are named; anything else is the generic sentence', () => {
    expect(classifySetPasswordError({ message: 'Failed to fetch' }, false)).toEqual({
      kind: 'failed',
      failure: { key: 'auth.error.network' },
    });
    expect(classifySetPasswordError({ message: 'Email rate limit exceeded' }, false)).toEqual({
      kind: 'failed',
      failure: { key: 'auth.error.rateLimited' },
    });
    expect(classifySetPasswordError({ message: 'database exploded', status: 500 }, false)).toEqual({
      kind: 'failed',
      failure: { key: 'profile.error.passwordSetFailed' },
    });
  });
});

describe('the new password is checked by the existing rules', () => {
  it('same strength rules and confirmation as sign-up and reset', () => {
    expect(validateNewPasswordForm('short1', 'short1')).toEqual({
      ok: false,
      errorKey: 'auth.error.passwordTooShort',
    });
    expect(validateNewPasswordForm('longenough1', 'longenough2')).toEqual({
      ok: false,
      errorKey: 'auth.error.passwordMismatch',
    });
    expect(validateNewPasswordForm('longenough1', 'longenough1')).toEqual({
      ok: true,
      newPassword: 'longenough1',
    });
  });
});

describe('validateReauthCodeForm', () => {
  it('accepts six digits, trims them, refuses anything else', () => {
    expect(validateReauthCodeForm(' 123456 ')).toEqual({ ok: true, code: '123456' });
    expect(validateReauthCodeForm('12345')).toEqual({ ok: false, errorKey: 'auth.error.invalidOtpCode' });
    expect(validateReauthCodeForm('abcdef')).toEqual({ ok: false, errorKey: 'auth.error.invalidOtpCode' });
  });
});
