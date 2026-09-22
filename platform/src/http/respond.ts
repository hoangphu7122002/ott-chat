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
};

export const statusForError = (code: ErrorCode): number => STATUS_BY_CODE[code];

export const errorResponse = (error: AppError): HttpResponse => ({
  status: statusForError(error.code),
  body: { error: { code: error.code, message: error.message, detail: error.detail } },
});

export const okResponse = (body: unknown, status = 200): HttpResponse => ({ status, body });

export const noContentResponse = (): HttpResponse => ({ status: 204 });
