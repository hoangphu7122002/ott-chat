import { type AppError, type Result, err, invalid, ok } from '@ott/kernel';

/**
 * Password strength and one-time-code rules (FR-1.1, FR-1.2).
 *
 * Matches Supabase Auth (`minimum_password_length = 8`, bcrypt 72-byte ceiling)
 * plus a letter-and-digit requirement so trivial all-digit or all-letter
 * passwords are rejected before hitting the auth provider.
 */
export interface Password {
  readonly value: string;
}

export interface OtpCode {
  readonly value: string;
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72;
export const OTP_CODE_LENGTH = 6;

export type PasswordViolation = 'too_short' | 'too_long' | 'missing_letter' | 'missing_digit';

const HAS_LETTER = /\p{L}/u;
const HAS_DIGIT = /\d/;
const OTP_PATTERN = /^\d{6}$/;

export const checkPasswordStrength = (input: string): PasswordViolation | null => {
  if (input.length < PASSWORD_MIN_LENGTH) return 'too_short';
  if (input.length > PASSWORD_MAX_LENGTH) return 'too_long';
  if (!HAS_LETTER.test(input)) return 'missing_letter';
  if (!HAS_DIGIT.test(input)) return 'missing_digit';
  return null;
};

export const isValidPassword = (input: string): boolean => checkPasswordStrength(input) === null;

export const createPassword = (input: string): Result<Password, AppError> => {
  const violation = checkPasswordStrength(input);
  switch (violation) {
    case 'too_short':
      return err(invalid(`password must be at least ${PASSWORD_MIN_LENGTH} characters`));
    case 'too_long':
      return err(invalid(`password must be at most ${PASSWORD_MAX_LENGTH} characters`));
    case 'missing_letter':
      return err(invalid('password must contain at least one letter'));
    case 'missing_digit':
      return err(invalid('password must contain at least one digit'));
    case null:
      return ok({ value: input });
  }
};

export const isValidOtpCode = (input: string): boolean => OTP_PATTERN.test(input.trim());

export const createOtpCode = (input: string): Result<OtpCode, AppError> => {
  const trimmed = input.trim();
  if (!OTP_PATTERN.test(trimmed)) {
    return err(invalid(`one-time code must be ${OTP_CODE_LENGTH} digits`));
  }
  return ok({ value: trimmed });
};
