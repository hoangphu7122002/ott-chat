import { appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  errorResponse,
  noContentResponse,
  okResponse,
  setInternalErrorReporter,
  statusForError,
} from '@ott/platform/http';
import type { AppError } from '@ott/kernel';

describe('statusForError', () => {
  it.each([
    [ErrorCode.NotFound, 404],
    [ErrorCode.Forbidden, 403],
    [ErrorCode.Unauthorised, 401],
    [ErrorCode.Invalid, 400],
    [ErrorCode.Conflict, 409],
    [ErrorCode.Internal, 500],
    [ErrorCode.RateLimited, 429],
    [ErrorCode.Unavailable, 503],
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

  it('injects retry-after header when rate-limited with retryAfterSec', () => {
    const response = errorResponse(appError(ErrorCode.RateLimited, 'quota exceeded', { retryAfterSec: 30 }));
    expect(response.status).toBe(429);
    expect(response.headers).toEqual({ 'retry-after': '30' });
    expect(response.body).toEqual({
      error: { code: 'RATE_LIMITED', message: 'quota exceeded', detail: { retryAfterSec: 30 } },
    });
  });
});

describe('errorResponse — UNAVAILABLE', () => {
  it('answers 503 with a Retry-After header, from detail when given', () => {
    const response = errorResponse(appError(ErrorCode.Unavailable, 'later', { retryAfterSec: 5 }));
    expect(response.status).toBe(503);
    expect(response.headers).toEqual({ 'retry-after': '5' });
  });

  it('defaults Retry-After to 2 seconds', () => {
    const response = errorResponse(appError(ErrorCode.Unavailable, 'later'));
    expect(response.headers).toEqual({ 'retry-after': '2' });
  });
});

describe('errorResponse — INTERNAL (W-14)', () => {
  it('never puts the internal message or detail in the body, and reports it instead', () => {
    const reported: AppError[] = [];
    setInternalErrorReporter((error) => reported.push(error));
    const leaky = appError(
      ErrorCode.Internal,
      'find: Failed query: select * from chat.x where id = $1 params: nope',
      {
        pgCode: '22P02',
      },
    );

    const response = errorResponse(leaky);

    expect(response).toEqual({
      status: 500,
      body: { error: { code: 'INTERNAL', message: 'internal error' } },
    });
    expect(JSON.stringify(response.body)).not.toContain('select');
    expect(reported).toEqual([leaky]);
  });
});

describe('okResponse', () => {
  it('defaults to 200', () => {
    expect(okResponse({ a: 1 })).toEqual({ status: 200, body: { a: 1 } });
  });

  it('accepts an explicit status', () => {
    expect(okResponse({ a: 1 }, 201)).toEqual({ status: 201, body: { a: 1 } });
  });

  it('accepts headers', () => {
    expect(okResponse({ a: 1 }, 200, { 'x-trace': '123' })).toEqual({
      status: 200,
      headers: { 'x-trace': '123' },
      body: { a: 1 },
    });
  });
});

describe('noContentResponse', () => {
  it('is 204 with no body', () => {
    expect(noContentResponse()).toEqual({ status: 204 });
  });
});
