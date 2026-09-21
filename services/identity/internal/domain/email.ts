import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/**
 * A validated, normalised email address. Always lower-case — two callers
 * spelling the same address differently must resolve to the same identity.
 */
export interface Email {
  readonly value: string;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export const createEmail = (input: string): Result<Email, AppError> => {
  const normalised = input.trim().toLowerCase();
  if (!EMAIL_PATTERN.test(normalised)) {
    return err(invalid(`not a valid email address: ${input}`));
  }
  return ok({ value: normalised });
};
