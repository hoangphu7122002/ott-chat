import { describe, expect, it } from 'vitest';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  formatCountdown,
  maskEmail,
  needsDisplayName,
  nextAuthStateAfterProfile,
  nextAuthStateForSession,
  resendSecondsLeft,
  sanitiseOtpInput,
} from './rules';
import type { AuthSessionState } from './rules';

/**
 * The pure rules behind the email-first flow: what the code field keeps, how
 * the countdown reads, and — the one decision with a security edge — who is
 * asked for a name after the code.
 */

describe('sanitiseOtpInput', () => {
  it('keeps digits only, so a pasted code works however it was written', () => {
    expect(sanitiseOtpInput('123456')).toBe('123456');
    expect(sanitiseOtpInput('123 456')).toBe('123456');
    expect(sanitiseOtpInput('123-456')).toBe('123456');
    expect(sanitiseOtpInput('code: 123456 ')).toBe('123456');
    expect(sanitiseOtpInput('12a3')).toBe('123');
  });

  it('keeps a leading zero (the field is text, not a number)', () => {
    expect(sanitiseOtpInput('012345')).toBe('012345');
  });

  it('never keeps more than six', () => {
    expect(sanitiseOtpInput('12345678')).toBe('123456');
  });

  it('is empty for nothing usable', () => {
    expect(sanitiseOtpInput('')).toBe('');
    expect(sanitiseOtpInput('abc')).toBe('');
  });
});

describe('the resend countdown', () => {
  const sentAt = 1_000_000;

  it('starts at the full cooldown and counts down to zero', () => {
    expect(resendSecondsLeft(sentAt, sentAt)).toBe(OTP_RESEND_COOLDOWN_SECONDS);
    expect(resendSecondsLeft(sentAt, sentAt + 18_000)).toBe(42);
    expect(resendSecondsLeft(sentAt, sentAt + 59_001)).toBe(1);
    expect(resendSecondsLeft(sentAt, sentAt + 60_000)).toBe(0);
    expect(resendSecondsLeft(sentAt, sentAt + 600_000)).toBe(0);
  });

  it('never exceeds the cooldown, even if the clock moved back', () => {
    expect(resendSecondsLeft(sentAt, sentAt - 5_000)).toBe(OTP_RESEND_COOLDOWN_SECONDS);
  });

  it('formats as m:ss', () => {
    expect(formatCountdown(42)).toBe('0:42');
    expect(formatCountdown(60)).toBe('1:00');
    expect(formatCountdown(5)).toBe('0:05');
    expect(formatCountdown(0)).toBe('0:00');
  });
});

describe('maskEmail', () => {
  it('shows where the code went without printing the whole address', () => {
    expect(maskEmail('an@example.com')).toBe('a***@example.com');
    expect(maskEmail('nguyen.hoang@gmail.com')).toBe('n***@gmail.com');
  });

  it('leaves something that is not an address alone', () => {
    expect(maskEmail('nope')).toBe('nope');
    expect(maskEmail('@x.com')).toBe('@x.com');
  });
});

describe('needsDisplayName — a new user is told apart by the verified session, not before', () => {
  it('asks when the session user has no name anywhere', () => {
    expect(needsDisplayName(undefined)).toBe(true);
    expect(needsDisplayName({})).toBe(true);
    expect(needsDisplayName({ display_name: '   ' })).toBe(true);
    expect(needsDisplayName({ display_name: 42 })).toBe(true);
  });

  it('does not ask a user who has a name, from any source', () => {
    expect(needsDisplayName({ display_name: 'An' })).toBe(false);
    expect(needsDisplayName({ full_name: 'An Nguyen' })).toBe(false); // Google
    expect(needsDisplayName({ name: 'An' })).toBe(false);
  });
});

describe('the name step in the session state machine', () => {
  const nameless = {
    id: 'u-1',
    email: 'new@example.com',
    displayName: 'new@example.com',
    needsDisplayName: true,
  };
  const named = { id: 'u-2', email: 'an@example.com', displayName: 'An', needsDisplayName: false };
  const signedOut: AuthSessionState<typeof nameless> = { status: 'signedOut', error: null };

  it('holds a nameless user out of the app after a code sign-in', () => {
    expect(nextAuthStateForSession(signedOut, 'SIGNED_IN', nameless, true)).toEqual({
      status: 'needsProfile',
      user: nameless,
      error: null,
    });
  });

  it('lets a user who has a name straight in, code or not', () => {
    expect(nextAuthStateForSession(signedOut, 'SIGNED_IN', named, true)).toEqual({
      status: 'signedIn',
      user: named,
    });
  });

  it('never asks a password or Google sign-in for a name', () => {
    expect(nextAuthStateForSession(signedOut, 'SIGNED_IN', nameless, false)).toEqual({
      status: 'signedIn',
      user: nameless,
    });
  });

  it('keeps the name step through USER_UPDATED and TOKEN_REFRESHED for the same user', () => {
    const holding = nextAuthStateForSession(signedOut, 'SIGNED_IN', nameless, true);
    expect(nextAuthStateForSession(holding, 'TOKEN_REFRESHED', nameless, false).status).toBe('needsProfile');
    expect(
      nextAuthStateForSession(holding, 'USER_UPDATED', { ...nameless, displayName: 'An' }, false).status,
    ).toBe('needsProfile');
  });

  it('enters the app only when the name is saved, and stays put with the error when it is not', () => {
    const holding = nextAuthStateForSession(signedOut, 'SIGNED_IN', nameless, true);
    expect(nextAuthStateAfterProfile(holding, { ok: false, error: 'auth.error.profileSaveFailed' })).toEqual({
      status: 'needsProfile',
      user: nameless,
      error: 'auth.error.profileSaveFailed',
    });
    const saved = { ...nameless, displayName: 'An', needsDisplayName: false };
    expect(nextAuthStateAfterProfile(holding, { ok: true, user: saved })).toEqual({
      status: 'signedIn',
      user: saved,
    });
  });
});
