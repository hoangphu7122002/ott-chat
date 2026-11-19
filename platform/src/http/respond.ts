import type { AppError, ErrorCode } from '@ott/kernel';
import type { HttpResponse } from './types.js';

/**
 * One question, one answer, for the whole API.
 *
 * This lives here rather than in each service for a reason that is not about
 * saving lines: if identity answered CONFLICT with 409 and chat answered it with
 * 400, the API would contradict itself and **no test would catch it**, because
 * each service only ever tests itself.
 */
const STATUS_BY_CODE: Record<ErrorCode, number> = {
  NOT_FOUND: 404,
  FORBIDDEN: 403,
  UNAUTHORISED: 401,
  INVALID: 400,
  CONFLICT: 409,
  INTERNAL: 500,
  RATE_LIMITED: 429,
  UNAVAILABLE: 503,
};

export const statusForError = (code: ErrorCode): number => STATUS_BY_CODE[code];

/** `Retry-After` on a 503 that did not say how long (seconds). */
export const DEFAULT_UNAVAILABLE_RETRY_AFTER_SEC = 2;

/** What a caller is told about any INTERNAL error — never more (W-14). */
export const INTERNAL_ERROR_MESSAGE = 'internal error';

/**
 * Where an INTERNAL error's real message goes instead of the response. One
 * JSON line on stderr, which is what a Lambda ships to CloudWatch. Not the
 * pino `Logger`: that module validates the environment at load, and this kit
 * must import without it (see `index.ts`). Replaceable so a test can capture it.
 */
let reportInternal = (error: AppError): void => {
  process.stderr.write(
    `${JSON.stringify({ level: 'error', msg: 'internal error', code: error.code, message: error.message, detail: error.detail })}\n`,
  );
};

export const setInternalErrorReporter = (reporter: (error: AppError) => void): void => {
  reportInternal = reporter;
};

/**
 * An INTERNAL error's message is for an operator, not a caller: it is where
 * `toAppError` puts the driver's text, which is the failed SQL and its
 * parameters. So it is logged and replaced, here, once, for every service —
 * a leak fixed in one handler would stay open in the next one written.
 */
export const errorResponse = (error: AppError): HttpResponse => {
  if (error.code === 'INTERNAL') {
    reportInternal(error);
    return {
      status: statusForError(error.code),
      body: { error: { code: error.code, message: INTERNAL_ERROR_MESSAGE } },
    };
  }
  const headers: Record<string, string> = {};
  if (error.code === 'RATE_LIMITED' && typeof error.detail?.retryAfterSec === 'number') {
    headers['retry-after'] = String(error.detail.retryAfterSec);
  }
  // 503 tells a client when to come back (RFC 9110 `Retry-After`, delay-seconds).
  if (error.code === 'UNAVAILABLE') {
    const wait = error.detail?.retryAfterSec;
    headers['retry-after'] = String(typeof wait === 'number' ? wait : DEFAULT_UNAVAILABLE_RETRY_AFTER_SEC);
  }
  return {
    status: statusForError(error.code),
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
    body: { error: { code: error.code, message: error.message, detail: error.detail } },
  };
};

export const okResponse = (
  body: unknown,
  status = 200,
  headers?: Readonly<Record<string, string>>,
): HttpResponse => (headers !== undefined ? { status, headers, body } : { status, body });

export const noContentResponse = (): HttpResponse => ({ status: 204 });
