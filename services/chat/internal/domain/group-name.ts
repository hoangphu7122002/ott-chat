import { type AppError, type Result, invalid, ok, err } from '@ott/kernel';

/** A group's name: 1-60 characters after trimming. */
export interface GroupName {
  readonly value: string;
}

const MIN_LENGTH = 1;
const MAX_LENGTH = 60;

export const createGroupName = (input: string): Result<GroupName, AppError> => {
  const trimmed = input.trim();
  if (trimmed.length < MIN_LENGTH || trimmed.length > MAX_LENGTH) {
    return err(invalid(`group name must be ${MIN_LENGTH}-${MAX_LENGTH} characters after trimming`));
  }
  return ok({ value: trimmed });
};
