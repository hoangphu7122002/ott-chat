import { describe, expect, it } from 'vitest';
import { isErr, isOk } from '@ott/kernel';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPasswordStrength,
  createOtpCode,
  createPassword,
  isValidOtpCode,
  isValidPassword,
} from '@identity/domain/password.js';

describe('Password and OtpCode', () => {
  it('accepts a valid password with letters and digits', () => {
    const result = createPassword(['correct', 'horse', '8'].join('-'));
    expect(isOk(result)).toBe(true);
    expect(isValidPassword(['correct', 'horse', '8'].join('-'))).toBe(true);
    expect(checkPasswordStrength(['correct', 'horse', '8'].join('-'))).toBeNull();
  });

  it('rejects passwords shorter than the minimum length', () => {
    expect(checkPasswordStrength('abc1234')).toBe('too_short');
    expect(isErr(createPassword('a1'.repeat(3)))).toBe(true);
    expect(isOk(createPassword('a'.repeat(PASSWORD_MIN_LENGTH - 1) + '1'))).toBe(true);
  });

  it('rejects passwords longer than the bcrypt 72-character limit', () => {
    const maxOk = 'a'.repeat(PASSWORD_MAX_LENGTH - 1) + '1';
    const tooLong = 'a'.repeat(PASSWORD_MAX_LENGTH) + '1';
    expect(isOk(createPassword(maxOk))).toBe(true);
    expect(checkPasswordStrength(tooLong)).toBe('too_long');
    expect(isErr(createPassword(tooLong))).toBe(true);
  });

  it('rejects passwords missing letters or digits', () => {
    expect(checkPasswordStrength('1'.repeat(8))).toBe('missing_letter');
    expect(isErr(createPassword('1'.repeat(8)))).toBe(true);
    expect(checkPasswordStrength('a'.repeat(8))).toBe('missing_digit');
    expect(isErr(createPassword('a'.repeat(8)))).toBe(true);
  });

  it('validates 6-digit one-time codes and trims surrounding spaces', () => {
    const valid = createOtpCode(' 123456 ');
    expect(isOk(valid)).toBe(true);
    if (valid.ok) {
      expect(valid.value.value).toBe('123456');
    }
    expect(isValidOtpCode('004219')).toBe(true);
    expect(isErr(createOtpCode('12345'))).toBe(true);
    expect(isErr(createOtpCode('1234567'))).toBe(true);
    expect(isErr(createOtpCode('12ab56'))).toBe(true);
  });
});
