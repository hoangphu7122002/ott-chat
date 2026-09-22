import type { AppError, ErrorCode } from '@ott/kernel';
import type { HttpResponse } from '@identity/adapters/inbound/http/types.js';

/** The one place an `AppError` code becomes a transport status (per the ticket's table). */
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
