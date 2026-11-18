import { describe, expect, it } from 'vitest';
import {
  OTP_RESEND_COOLDOWN_SECONDS,
  formatCountdown,
  isValidOtpCode,
  maskEmail,
  resendSecondsLeft,
  sanitiseOtpInput,
} from './otp';

describe('sanitiseOtpInput', () => {
  it('keeps digits only, at most six, whatever was pasted', () => {
    expect(sanitiseOtpInput('123 456')).toBe('123456');
    expect(sanitiseOtpInput('123-456')).toBe('123456');
    expect(sanitiseOtpInput('code: 123456 ')).toBe('123456');
    expect(sanitiseOtpInput('12345678')).toBe('123456');
    expect(sanitiseOtpInput('abc')).toBe('');
  });
});

describe('isValidOtpCode', () => {
  it('is exactly six digits', () => {
    expect(isValidOtpCode('123456')).toBe(true);
    expect(isValidOtpCode(' 000123 ')).toBe(true);
    expect(isValidOtpCode('12345')).toBe(false);
    expect(isValidOtpCode('1234567')).toBe(false);
    expect(isValidOtpCode('12345a')).toBe(false);
  });
});

describe('resendSecondsLeft', () => {
  it('counts down from the cooldown and never goes below zero', () => {
    expect(resendSecondsLeft(0, 0)).toBe(OTP_RESEND_COOLDOWN_SECONDS);
    expect(resendSecondsLeft(0, 20_000)).toBe(40);
    expect(resendSecondsLeft(0, 59_001)).toBe(1);
    expect(resendSecondsLeft(0, 60_000)).toBe(0);
    expect(resendSecondsLeft(0, 90_000)).toBe(0);
  });

  it('a clock that moved backwards never waits longer than the cooldown', () => {
    expect(resendSecondsLeft(100_000, 0)).toBe(OTP_RESEND_COOLDOWN_SECONDS);
  });
});

describe('formatCountdown and maskEmail', () => {
  it('formats m:ss', () => {
    expect(formatCountdown(42)).toBe('0:42');
    expect(formatCountdown(75)).toBe('1:15');
    expect(formatCountdown(-3)).toBe('0:00');
  });

  it('masks all but the first character of the local part', () => {
    expect(maskEmail('an@example.com')).toBe('a***@example.com');
    expect(maskEmail('not-an-email')).toBe('not-an-email');
  });
});
