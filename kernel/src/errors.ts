/**
 * The shape every layer fails with. Adapters map these onto transport codes at
 * the boundary; nothing inside `application` or `domain` knows about HTTP.
 */
export const ErrorCode = {
  NotFound: 'NOT_FOUND',
  Forbidden: 'FORBIDDEN',
  Unauthorised: 'UNAUTHORISED',
  Conflict: 'CONFLICT',
  Invalid: 'INVALID',
  Internal: 'INTERNAL',
  RateLimited: 'RATE_LIMITED',
  Unavailable: 'UNAVAILABLE',
} as const;

export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface AppError {
  readonly code: ErrorCode;
  readonly message: string;
  /** Safe to show a user. Anything else stays in the logs. */
  readonly detail?: Record<string, string | number | boolean>;
}

export const appError = (
  code: ErrorCode,
  message: string,
  detail?: Record<string, string | number | boolean>,
): AppError => (detail === undefined ? { code, message } : { code, message, detail });

export const notFound = (what: string): AppError => appError(ErrorCode.NotFound, `${what} not found`);
export const forbidden = (why: string): AppError => appError(ErrorCode.Forbidden, why);
export const invalid = (why: string): AppError => appError(ErrorCode.Invalid, why);
export const rateLimited = (why: string, retryAfterSec?: number): AppError =>
  appError(ErrorCode.RateLimited, why, retryAfterSec !== undefined ? { retryAfterSec } : undefined);
export const unavailable = (why: string): AppError => appError(ErrorCode.Unavailable, why);
