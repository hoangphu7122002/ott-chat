import { appError, ErrorCode, type AppError } from '@ott/kernel';

/** Postgres error code for a unique-constraint violation. */
export const UNIQUE_VIOLATION = '23505';

interface PgError {
  readonly code?: string;
}

const isPgError = (error: unknown): error is PgError =>
  typeof error === 'object' && error !== null && 'code' in error;

export const pgErrorCode = (error: unknown): string | undefined =>
  isPgError(error) ? error.code : undefined;

/** A failed query becomes an `AppError`, mapped at this layer — never thrown onward. */
export const toAppError = (context: string, error: unknown): AppError => {
  const code = pgErrorCode(error);
  const message = error instanceof Error ? error.message : 'unknown database error';
  return appError(
    ErrorCode.Internal,
    `${context}: ${message}`,
    code === undefined ? undefined : { pgCode: code },
  );
};
