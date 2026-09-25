import { appError, ErrorCode, type AppError } from '@ott/kernel';

interface NamedError {
  readonly name?: string;
}

const isNamedError = (error: unknown): error is NamedError =>
  typeof error === 'object' && error !== null && 'name' in error;

/** A failed store call becomes an `AppError`, mapped at this boundary — never thrown onward. */
export const toAppError = (context: string, error: unknown): AppError => {
  const name = isNamedError(error) ? error.name : undefined;
  const message = error instanceof Error ? error.message : 'unknown store error';
  return appError(
    ErrorCode.Internal,
    `${context}: ${message}`,
    name === undefined ? undefined : { errorName: name },
  );
};
