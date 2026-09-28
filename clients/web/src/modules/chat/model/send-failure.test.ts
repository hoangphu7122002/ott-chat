import { describe, expect, it } from 'vitest';
import { describeSendFailure } from './send-failure';

describe('describeSendFailure', () => {
  it('a refusal the server explains is shown verbatim and not offered for retry (FR-7.2)', () => {
    const failure = describeSendFailure({
      code: 'FORBIDDEN',
      message: 'this message was not sent: it contains a banned term',
      status: 403,
    });
    expect(failure).toEqual({
      reason: 'this message was not sent: it contains a banned term',
      retryable: false,
    });
  });

  it('an invalid request is not retryable either', () => {
    expect(describeSendFailure({ code: 'INVALID', message: 'body is empty', status: 400 }).retryable).toBe(
      false,
    );
  });

  it('a request that never reached the server can be retried', () => {
    expect(describeSendFailure({ code: 'NETWORK', message: 'Could not reach the server.' })).toEqual({
      reason: 'Failed to send',
      retryable: true,
    });
  });

  it.each([500, 503, 401, 408, 429])('status %i can be retried', (status) => {
    expect(describeSendFailure({ code: 'X', message: 'x', status }).retryable).toBe(true);
  });
});
