import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/** A display name: 1–50 characters after trimming. */
export interface DisplayName {
  readonly value: string;
}

const MIN_LENGTH = 1;
const MAX_LENGTH = 50;

export const createDisplayName = (input: string): Result<DisplayName, AppError> => {
  const trimmed = input.trim();
  if (trimmed.length < MIN_LENGTH || trimmed.length > MAX_LENGTH) {
    return err(invalid(`display name must be ${MIN_LENGTH}-${MAX_LENGTH} characters after trimming`));
  }
  return ok({ value: trimmed });
};
