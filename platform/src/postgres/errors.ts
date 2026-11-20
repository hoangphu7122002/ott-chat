import { appError, ErrorCode, type AppError } from '@ott/kernel';

interface PgError {
  readonly code?: string;
}

const isPgError = (error: unknown): error is PgError =>
  typeof error === 'object' && error !== null && 'code' in error;

/** How long a caller is told to wait before trying again when the database is unreachable. */
export const DB_UNAVAILABLE_RETRY_AFTER_SEC = 2;

/**
 * Codes that mean "the database could not be reached or the connection died" —
 * postgres.js's own (`CONNECT_TIMEOUT`, `CONNECTION_*`), Node's socket errors,
 * and the Postgres server states that say "not now": 57P01/02/03 (shutdown,
 * cannot connect now) and 53300 (too many connections). Class 08 (connection
 * exception) is matched by prefix below. A constraint, syntax or data error is
 * none of these and stays INTERNAL.
 */
const CONNECTION_CODES = new Set([
  'CONNECT_TIMEOUT',
  'CONNECTION_CLOSED',
  'CONNECTION_DESTROYED',
  'CONNECTION_ENDED',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'EPIPE',
  'ENOTFOUND',
  'EAI_AGAIN',
  '57P01',
  '57P02',
  '57P03',
  '53300',
]);

/** For drivers that report these only in the message (pg-style pools, wrapped errors). */
const CONNECTION_MESSAGE =
  /connection terminated|timeout exceeded when trying to connect|terminating connection/i;

/**
 * True when `error` — or what it wraps (drizzle puts the driver's error in
 * `cause`) — is a connection-level failure rather than something wrong with the
 * query. Safe to call on anything.
 */
export const isConnectionError = (error: unknown, depth = 0): boolean => {
  if (typeof error !== 'object' || error === null || depth > 3) return false;
  const code = isPgError(error) ? error.code : undefined;
  if (typeof code === 'string' && (CONNECTION_CODES.has(code) || code.startsWith('08'))) return true;
  if (error instanceof Error && CONNECTION_MESSAGE.test(error.message)) return true;
  return isConnectionError((error as { cause?: unknown }).cause, depth + 1);
};

/**
 * A failed query becomes an `AppError`, mapped at this layer — never thrown onward.
 *
 * A connection-level failure is UNAVAILABLE (503 + `Retry-After`), not INTERNAL:
 * the request may well succeed in a moment, and the caller should be told so
 * instead of "internal error". Its message is generic on purpose — the driver's
 * text names the database host — and goes to stderr for the operator instead.
 */
export const toAppError = (context: string, error: unknown): AppError => {
  const code = isPgError(error) ? error.code : undefined;
  const message = error instanceof Error ? error.message : 'unknown database error';
  if (isConnectionError(error)) {
    process.stderr.write(
      `${JSON.stringify({ level: 'warn', msg: 'database unavailable', context, code, message })}\n`,
    );
    return appError(ErrorCode.Unavailable, 'service temporarily unavailable', {
      retryAfterSec: DB_UNAVAILABLE_RETRY_AFTER_SEC,
    });
  }
  return appError(
    ErrorCode.Internal,
    `${context}: ${message}`,
    code === undefined ? undefined : { pgCode: code },
  );
};

/**
 * `toAppError` for a statement whose parameters include a secret (an invite or
 * QR token, D-175, D-176). The driver's message quotes the failed query **with
 * its parameters**, and `toAppError` copies that message into the `AppError`
 * and, for a connection failure, onto stderr. Every occurrence of each secret is
 * replaced first, so a token can never reach a log or a response through an
 * error. The pg code and the error's shape are kept: only the text changes.
 */
export const toAppErrorRedacted = (context: string, error: unknown, secrets: readonly string[]): AppError =>
  toAppError(
    context,
    redact(
      error,
      secrets.filter((secret) => secret.length > 0),
      0,
    ),
  );

const redact = (error: unknown, secrets: readonly string[], depth: number): unknown => {
  if (!(error instanceof Error) || depth > 3) return new Error('database error');
  const clean = new Error(scrub(error.message, secrets));
  const code = isPgError(error) ? error.code : undefined;
  if (code !== undefined) Object.assign(clean, { code });
  const cause = (error as { cause?: unknown }).cause;
  if (cause !== undefined) Object.assign(clean, { cause: redact(cause, secrets, depth + 1) });
  return clean;
};

const scrub = (text: string, secrets: readonly string[]): string =>
  secrets.reduce((acc, secret) => acc.split(secret).join('[redacted]'), text);
