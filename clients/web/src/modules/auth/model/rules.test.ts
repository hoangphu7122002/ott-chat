import { describe, expect, it } from 'vitest';
import {
  DISPLAY_NAME_MAX,
  PASSWORD_MAX_LENGTH,
  checkPasswordStrength,
  isValidDisplayName,
  isValidEmail,
  isValidOtpCode,
  isValidPassword,
  normaliseEmail,
  normaliseOtpCode,
  resolveSessionDisplayName,
  sanitiseSignInError,
  validateOtpRequestForm,
  validateOtpVerifyForm,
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
      expect(validateSignUpForm('an@example.com', ['correct', 'horse', '8'].join('-'), '  An Nguyễn  ')).toEqual({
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
        validateSignUpForm('an@example.com', ['correct', 'horse', '8'].join('-'), 'a'.repeat(DISPLAY_NAME_MAX + 1)),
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
  });

  describe('FR-1.2 error sanitisation and OAuth metadata resolution', () => {
    it('replaces errors that reveal whether an email exists', () => {
      const fallback = 'Invalid login credentials';
      expect(sanitiseSignInError('User not found', fallback)).toBe(fallback);
      expect(sanitiseSignInError('Email not confirmed', fallback)).toBe(fallback);
      expect(sanitiseSignInError('Signups not allowed for otp', fallback)).toBe(fallback);
      expect(sanitiseSignInError('Invalid login credentials', fallback)).toBe('Invalid login credentials');
    });

    it('resolves display name from display_name, full_name, name, or email', () => {
      expect(resolveSessionDisplayName({ display_name: 'An' }, 'an@example.com')).toBe('An');
      expect(resolveSessionDisplayName({ full_name: 'Google User' }, 'g@example.com')).toBe('Google User');
      expect(resolveSessionDisplayName({ name: 'OAuth Name' }, 'g@example.com')).toBe('OAuth Name');
      expect(resolveSessionDisplayName({}, 'an@example.com')).toBe('an@example.com');
    });
  });
});
