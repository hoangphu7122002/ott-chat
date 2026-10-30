import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/** A display name: 1–50 characters after trimming, with no control characters (FR-1.3). */
export interface DisplayName {
  readonly value: string;
}

export const DISPLAY_NAME_MIN_LENGTH = 1;
export const DISPLAY_NAME_MAX_LENGTH = 50;

const CONTROL_CHAR_PATTERN = /\p{Cc}/u;

export const isValidDisplayName = (input: string): boolean => {
  const trimmed = input.trim();
  if (trimmed.length < DISPLAY_NAME_MIN_LENGTH || trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    return false;
  }
  return !CONTROL_CHAR_PATTERN.test(trimmed);
};

export const createDisplayName = (input: string): Result<DisplayName, AppError> => {
  const trimmed = input.trim();
  if (trimmed.length < DISPLAY_NAME_MIN_LENGTH || trimmed.length > DISPLAY_NAME_MAX_LENGTH) {
    return err(
      invalid(
        `display name must be ${DISPLAY_NAME_MIN_LENGTH}-${DISPLAY_NAME_MAX_LENGTH} characters after trimming`,
      ),
    );
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    return err(invalid('display name must not contain control characters'));
  }
  return ok({ value: trimmed });
};
