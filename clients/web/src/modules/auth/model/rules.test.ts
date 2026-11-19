import { describe, expect, it } from 'vitest';
import {
  DISPLAY_NAME_MAX,
  PASSWORD_MAX_LENGTH,
  checkPasswordStrength,
  accountHasPassword,
  hasEmailPasswordIdentity,
  isValidDisplayName,
  isValidEmail,
  isValidOtpCode,
  isValidPassword,
  normaliseEmail,
  normaliseOtpCode,
  nextAuthStateAfterPasswordRecovery,
  nextAuthStateForSession,
  resolveSessionDisplayName,
  sanitisePasswordFlowError,
  sanitiseSignInError,
  sanitiseSignUpError,
  shouldShowGoogleSignIn,
  validateChangePasswordForm,
  validateNewPasswordForm,
  validateOtpRequestForm,
  validateOtpVerifyForm,
  validatePasswordResetRequestForm,
  validateProfileForm,
  validateSignInForm,
  validateSignUpForm,
} from './rules';

describe('auth & profile client rules', () => {
  describe('email validation', () => {
    it('normalises and accepts valid addresses', () => {
      expect(normaliseEmail('  An.Nguyen+1@Example.COM ')).toBe('an.nguyen+1@example.com');
      expect(isValidEmail('smoke@ott.local')).toBe(true);
    });

    it('rejects malformed addresses', () => {
      expect(isValidEmail('')).toBe(false);
      expect(isValidEmail('not-an-email')).toBe(false);
      expect(isValidEmail('an@localhost')).toBe(false);
      expect(isValidEmail('.an@example.com')).toBe(false);
      expect(isValidEmail('an..b@example.com')).toBe(false);
      expect(normaliseEmail('bad@domain')).toBeNull();
    });
  });

  describe('password strength validation', () => {
    it('accepts passwords with 8–72 chars containing letters and digits', () => {
      expect(isValidPassword(['correct', 'horse', '8'].join('-'))).toBe(true);
      expect(checkPasswordStrength(['correct', 'horse', '8'].join('-'))).toBeNull();
    });

    it('identifies each password strength violation', () => {
      expect(checkPasswordStrength('short1')).toBe('too_short');
      expect(checkPasswordStrength('a'.repeat(PASSWORD_MAX_LENGTH) + '1')).toBe('too_long');
      expect(checkPasswordStrength('1'.repeat(8))).toBe('missing_letter');
      expect(checkPasswordStrength('a'.repeat(8))).toBe('missing_digit');
    });
  });

  describe('one-time code validation', () => {
    it('accepts 6-digit codes and rejects anything else', () => {
      expect(isValidOtpCode(' 049281 ')).toBe(true);
      expect(normaliseOtpCode(' 049281 ')).toBe('049281');
      expect(isValidOtpCode('12345')).toBe(false);
      expect(isValidOtpCode('1234567')).toBe(false);
      expect(isValidOtpCode('12ab56')).toBe(false);
    });
  });

  describe('form validators', () => {
    it('validateSignInForm checks email and non-empty password without enforcing strength', () => {
      expect(validateSignInForm('  An@Example.com ', ['wrong', 'password', 'x'].join('-'))).toEqual({
        ok: true,
        email: 'an@example.com',
        password: ['wrong', 'password', 'x'].join('-'),
      });
      expect(validateSignInForm('bad', 'pw')).toEqual({
        ok: false,
        errorKey: 'auth.error.invalidEmail',
      });
      expect(validateSignInForm('an@example.com', '')).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordRequired',
      });
    });

    it('validateSignUpForm enforces email, password strength, and optional display name', () => {
      expect(validateSignUpForm('an@example.com', ['correct', 'horse', '8'].join('-'))).toEqual({
        ok: true,
        email: 'an@example.com',
        password: ['correct', 'horse', '8'].join('-'),
      });
      expect(
        validateSignUpForm('an@example.com', ['correct', 'horse', '8'].join('-'), '  An Nguyễn  '),
      ).toEqual({
        ok: true,
        email: 'an@example.com',
        password: ['correct', 'horse', '8'].join('-'),
        displayName: 'An Nguyễn',
      });
      expect(validateSignUpForm('an@example.com', 'short1')).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordTooShort',
      });
      expect(validateSignUpForm('an@example.com', ['correct', 'horse', '8'].join('-'), '   ')).toEqual({
        ok: false,
        errorKey: 'auth.error.invalidDisplayName',
      });
      expect(
        validateSignUpForm(
          'an@example.com',
          ['correct', 'horse', '8'].join('-'),
          'a'.repeat(DISPLAY_NAME_MAX + 1),
        ),
      ).toEqual({
        ok: false,
        errorKey: 'auth.error.invalidDisplayName',
      });
    });

    it('validateOtpRequestForm and validateOtpVerifyForm check email and 6-digit code', () => {
      expect(validateOtpRequestForm(' An@Example.com ')).toEqual({
        ok: true,
        email: 'an@example.com',
      });
      expect(validateOtpRequestForm('invalid')).toEqual({
        ok: false,
        errorKey: 'auth.error.invalidEmail',
      });
      expect(validateOtpVerifyForm('An@Example.com', ' 654321 ')).toEqual({
        ok: true,
        email: 'an@example.com',
        code: '654321',
      });
      expect(validateOtpVerifyForm('An@Example.com', '123')).toEqual({
        ok: false,
        errorKey: 'auth.error.invalidOtpCode',
      });
    });

    it('validateProfileForm enforces 1–50 trimmed characters with no control chars', () => {
      expect(validateProfileForm('  Bình Trần  ')).toEqual({
        ok: true,
        displayName: 'Bình Trần',
      });
      expect(validateProfileForm('   ')).toEqual({
        ok: false,
        errorKey: 'profile.displayNameInvalid',
      });
      expect(isValidDisplayName('Bình\u0007Trần')).toBe(false);
    });

    it('validatePasswordResetRequestForm validates and normalises the email address (FR-1.7)', () => {
      expect(validatePasswordResetRequestForm('  An@Example.com  ')).toEqual({
        ok: true,
        email: 'an@example.com',
      });
      expect(validatePasswordResetRequestForm('not-an-email')).toEqual({
        ok: false,
        errorKey: 'auth.error.invalidEmail',
      });
    });

    it('validateNewPasswordForm enforces password strength and confirmation match (FR-1.7)', () => {
      expect(
        validateNewPasswordForm(['new', 'horse', '9'].join('-'), ['new', 'horse', '9'].join('-')),
      ).toEqual({
        ok: true,
        newPassword: ['new', 'horse', '9'].join('-'),
      });
      expect(validateNewPasswordForm('short1', 'short1')).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordTooShort',
      });
      expect(validateNewPasswordForm('1'.repeat(8), '1'.repeat(8))).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordMissingLetter',
      });
      expect(validateNewPasswordForm(['new', 'horse', '9'].join('-'), ['different', '9'].join('-'))).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordMismatch',
      });
    });

    it('validateChangePasswordForm requires current password, strength, match, and difference (FR-1.4)', () => {
      expect(
        validateChangePasswordForm(
          ['old', 'horse', '8'].join('-'),
          ['new', 'horse', '9'].join('-'),
          ['new', 'horse', '9'].join('-'),
        ),
      ).toEqual({
        ok: true,
        currentPassword: ['old', 'horse', '8'].join('-'),
        newPassword: ['new', 'horse', '9'].join('-'),
      });
      expect(
        validateChangePasswordForm('', ['new', 'horse', '9'].join('-'), ['new', 'horse', '9'].join('-')),
      ).toEqual({
        ok: false,
        errorKey: 'profile.error.currentPasswordRequired',
      });
      expect(validateChangePasswordForm(['old', 'horse', '8'].join('-'), 'short1', 'short1')).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordTooShort',
      });
      expect(
        validateChangePasswordForm(
          ['old', 'horse', '8'].join('-'),
          ['new', 'horse', '9'].join('-'),
          ['mismatch', '9'].join('-'),
        ),
      ).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordMismatch',
      });
      expect(
        validateChangePasswordForm(
          ['same', 'horse', '8'].join('-'),
          ['same', 'horse', '8'].join('-'),
          ['same', 'horse', '8'].join('-'),
        ),
      ).toEqual({
        ok: false,
        errorKey: 'auth.error.passwordUnchanged',
      });
    });
  });

  describe('FR-1.2 / FR-1.4 / FR-1.7 error sanitisation and OAuth metadata resolution', () => {
    it('sanitiseSignInError uses an allow-list: replaces existence leaks and unknown errors, keys the safe ones', () => {
      const fallback = 'auth.error.invalidCredentials' as const;
      // Leaked-existence wording -> fallback
      expect(sanitiseSignInError('User not found', fallback)).toBe(fallback);
      expect(sanitiseSignInError('Signups not allowed for otp', fallback)).toBe(fallback);
      // Unknown provider message -> fallback
      expect(sanitiseSignInError('Some unexpected internal database error', fallback)).toBe(fallback);
      expect(sanitiseSignInError('Invalid login credentials', fallback)).toBe(fallback);
      expect(sanitiseSignInError('', fallback)).toBe(fallback);
      // The caller picks the fallback: a wrong one-time code is not a wrong password
      expect(sanitiseSignInError('Token has expired or is invalid', 'auth.error.invalidOtp')).toBe(
        'auth.error.invalidOtp',
      );
      // Known-safe messages -> a catalogue key, never the provider's English (BUG-8)
      expect(sanitiseSignInError('Email not confirmed', fallback)).toBe('auth.error.emailNotConfirmed');
      // D-126 lock: Supabase answers this before checking the password, so naming it leaks nothing new
      expect(sanitiseSignInError('User is banned', fallback)).toBe('auth.error.accountLocked');
      expect(sanitiseSignInError('User is banned', 'auth.error.invalidOtp')).toBe('auth.error.accountLocked');
      expect(sanitiseSignInError('Email rate limit exceeded', fallback)).toBe('auth.error.rateLimited');
      expect(sanitiseSignInError('over_email_send_rate_limit', fallback)).toBe('auth.error.rateLimited');
      expect(
        sanitiseSignInError('For security purposes, you can only request this after 42 seconds.', fallback),
      ).toBe('auth.error.rateLimited');
      expect(
        sanitiseSignInError(
          'For security purposes, you can only request this once every 60 seconds',
          fallback,
        ),
      ).toBe('auth.error.rateLimited');
      expect(sanitiseSignInError('Failed to fetch.', fallback)).toBe('auth.error.network');
      expect(sanitiseSignInError('Request timed out', fallback)).toBe('auth.error.network');
    });

    it('sanitisePasswordFlowError uses an allow-list and returns fallback for unknown errors', () => {
      const fallback = 'auth.error.passwordUpdateFailed' as const;
      expect(sanitisePasswordFlowError('User not found', fallback)).toBe(fallback);
      expect(sanitisePasswordFlowError('Invalid login credentials', fallback)).toBe(fallback);
      expect(sanitisePasswordFlowError('Auth session missing!', fallback)).toBe(fallback);
      expect(sanitisePasswordFlowError('', fallback)).toBe(fallback);
      expect(
        sanitisePasswordFlowError('New password should be different from the old password.', fallback),
      ).toBe('auth.error.passwordUnchanged');
      expect(sanitisePasswordFlowError('same_password', fallback)).toBe('auth.error.passwordUnchanged');
      expect(sanitisePasswordFlowError('Email rate limit exceeded', fallback)).toBe('auth.error.rateLimited');
      // "Email not confirmed" is a sign-in answer, not a password-flow one
      expect(sanitisePasswordFlowError('Email not confirmed', fallback)).toBe(fallback);
    });

    it('sanitiseSignUpError names a duplicate email and keys the rest (FR-1.1)', () => {
      expect(sanitiseSignUpError('User already registered')).toBe('auth.error.emailTaken');
      expect(sanitiseSignUpError('Password should be at least 6 characters.')).toBe(
        'auth.error.passwordTooShort',
      );
      expect(sanitiseSignUpError('For security purposes, you can only request this after 42 seconds.')).toBe(
        'auth.error.rateLimited',
      );
      expect(sanitiseSignUpError('Failed to fetch')).toBe('auth.error.network');
      expect(sanitiseSignUpError('Database error saving new user')).toBe('auth.error.signUpFailed');
    });

    it('resolves display name from display_name, full_name, name, or email', () => {
      expect(resolveSessionDisplayName({ display_name: 'An' }, 'an@example.com')).toBe('An');
      expect(resolveSessionDisplayName({ full_name: 'Google User' }, 'g@example.com')).toBe('Google User');
      expect(resolveSessionDisplayName({ name: 'OAuth Name' }, 'g@example.com')).toBe('OAuth Name');
      expect(resolveSessionDisplayName({}, 'an@example.com')).toBe('an@example.com');
    });

    it('hasEmailPasswordIdentity detects whether a session user has an email identity (FR-1.4)', () => {
      expect(hasEmailPasswordIdentity({ identities: [{ provider: 'google' }] })).toBe(false);
      expect(
        hasEmailPasswordIdentity({
          identities: [{ provider: 'google' }, { provider: 'email' }],
        }),
      ).toBe(true);
      expect(
        hasEmailPasswordIdentity({
          identities: [],
          app_metadata: { providers: ['google'] },
        }),
      ).toBe(false);
      expect(
        hasEmailPasswordIdentity({
          app_metadata: { providers: ['google', 'email'] },
        }),
      ).toBe(true);
      expect(
        hasEmailPasswordIdentity({
          app_metadata: { provider: 'google' },
        }),
      ).toBe(false);
      expect(
        hasEmailPasswordIdentity({
          app_metadata: { provider: 'email' },
        }),
      ).toBe(true);
      expect(hasEmailPasswordIdentity({})).toBe(true);
      expect(hasEmailPasswordIdentity(null)).toBe(true);
    });

    it('accountHasPassword: an emailed-code account has an email identity but no password (BUG-017)', () => {
      const emailIdentity = { identities: [{ provider: 'email' }] };
      // emailed-code session, no flag: no password, so no old-password form
      expect(accountHasPassword(emailIdentity, ['otp'])).toBe(false);
      // Google account (code step ends in otp): no email identity
      expect(accountHasPassword({ identities: [{ provider: 'google' }] }, ['otp'])).toBe(false);
      // password session, unreadable token, mock session: the form stays
      expect(accountHasPassword(emailIdentity, ['password'])).toBe(true);
      expect(accountHasPassword(emailIdentity, ['otp', 'password'])).toBe(true);
      expect(accountHasPassword(emailIdentity, null)).toBe(true);
      // the app's flag wins, even for a code session or a Google-only account that set one
      expect(accountHasPassword({ ...emailIdentity, user_metadata: { has_password: true } }, ['otp'])).toBe(
        true,
      );
      expect(
        accountHasPassword({ identities: [{ provider: 'google' }], user_metadata: { has_password: true } }, [
          'otp',
        ]),
      ).toBe(true);
      expect(accountHasPassword(null, null)).toBe(true);
    });

    it('shouldShowGoogleSignIn: Google is one of the two landing choices, and nowhere else (FR-1.2, D-155)', () => {
      expect(shouldShowGoogleSignIn('landing', false)).toBe(false);
      expect(shouldShowGoogleSignIn('landing', true)).toBe(true);
      for (const mode of [
        'email',
        'password',
        'register',
        'code',
        'name',
        'forgotPassword',
        'resetPassword',
      ] as const) {
        expect(shouldShowGoogleSignIn(mode, true)).toBe(false);
      }
    });
  });

  describe('FR-1.7 password-recovery state machine', () => {
    const userA = { id: 'u-1', email: 'an@example.com', displayName: 'An', hasPassword: true };
    const userB = { id: 'u-2', email: 'binh@example.com', displayName: 'Bình', hasPassword: true };

    it('transitions into passwordRecovery on PASSWORD_RECOVERY event', () => {
      const initial = { status: 'signedOut' as const, error: null };
      const state = nextAuthStateForSession(initial, 'PASSWORD_RECOVERY', userA);
      expect(state).toEqual({
        status: 'passwordRecovery',
        user: userA,
        error: null,
      });
    });

    it('stays in passwordRecovery on TOKEN_REFRESHED and SIGNED_IN for the same user', () => {
      const recoveryState = nextAuthStateForSession(
        { status: 'signedOut', error: null },
        'PASSWORD_RECOVERY',
        userA,
      );
      const afterRefresh = nextAuthStateForSession(recoveryState, 'TOKEN_REFRESHED', userA);
      expect(afterRefresh).toEqual({
        status: 'passwordRecovery',
        user: userA,
        error: null,
      });
      const afterSignedIn = nextAuthStateForSession(afterRefresh, 'SIGNED_IN', userA);
      expect(afterSignedIn).toEqual({
        status: 'passwordRecovery',
        user: userA,
        error: null,
      });
      // Even USER_UPDATED from onAuthStateChange keeps passwordRecovery until completePasswordRecovery succeeds
      const afterUserUpdated = nextAuthStateForSession(afterSignedIn, 'USER_UPDATED', userA);
      expect(afterUserUpdated).toEqual({
        status: 'passwordRecovery',
        user: userA,
        error: null,
      });
      // Different user signing in switches to signedIn for that user
      expect(nextAuthStateForSession(afterSignedIn, 'SIGNED_IN', userB)).toEqual({
        status: 'signedIn',
        user: userB,
      });
    });

    it('leaves passwordRecovery to signedIn only after completePasswordRecovery succeeds', () => {
      const recoveryState = nextAuthStateForSession(
        { status: 'signedOut', error: null },
        'PASSWORD_RECOVERY',
        userA,
      );
      // Failed update keeps passwordRecovery with the sanitised error
      const afterFailure = nextAuthStateAfterPasswordRecovery(recoveryState, {
        ok: false,
        error: 'auth.error.passwordUpdateFailed',
      });
      expect(afterFailure).toEqual({
        status: 'passwordRecovery',
        user: userA,
        error: 'auth.error.passwordUpdateFailed',
      });
      // Subsequent TOKEN_REFRESHED preserves the recovery error
      expect(nextAuthStateForSession(afterFailure, 'TOKEN_REFRESHED', userA)).toEqual(afterFailure);

      // Successful completePasswordRecovery transitions to signedIn
      const updatedUserA = { ...userA, displayName: 'An Updated' };
      const afterSuccess = nextAuthStateAfterPasswordRecovery(afterFailure, {
        ok: true,
        user: updatedUserA,
      });
      expect(afterSuccess).toEqual({
        status: 'signedIn',
        user: updatedUserA,
      });
    });
  });
});
