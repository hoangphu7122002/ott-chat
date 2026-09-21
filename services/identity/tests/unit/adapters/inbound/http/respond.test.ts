import { appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  errorResponse,
  noContentResponse,
  okResponse,
  statusForError,
} from '../../../../../internal/adapters/inbound/http/respond.js';

describe('statusForError', () => {
  it.each([
    [ErrorCode.NotFound, 404],
    [ErrorCode.Forbidden, 403],
    [ErrorCode.Unauthorised, 401],
    [ErrorCode.Invalid, 400],
    [ErrorCode.Conflict, 409],
    [ErrorCode.Internal, 500],
  ])('maps %s to %i', (code, status) => {
    expect(statusForError(code)).toBe(status);
  });
});

describe('errorResponse', () => {
  it('carries the code, message and detail in the body', () => {
    const response = errorResponse(appError(ErrorCode.Invalid, 'bad input', { field: 'displayName' }));
    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      error: { code: 'INVALID', message: 'bad input', detail: { field: 'displayName' } },
    });
  });
});

describe('okResponse', () => {
  it('defaults to 200', () => {
    expect(okResponse({ a: 1 })).toEqual({ status: 200, body: { a: 1 } });
  });

  it('accepts an explicit status', () => {
    expect(okResponse({ a: 1 }, 201)).toEqual({ status: 201, body: { a: 1 } });
  });
});

describe('noContentResponse', () => {
  it('is 204 with no body', () => {
    expect(noContentResponse()).toEqual({ status: 204 });
  });
});
