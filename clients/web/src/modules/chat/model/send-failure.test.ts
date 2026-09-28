import { describe, expect, it } from 'vitest';
import { describeSendFailure } from './send-failure';

describe('describeSendFailure', () => {
  it('a refusal the server explains is shown verbatim and not offered for retry (FR-7.2)', () => {
    const failure = describeSendFailure({
      code: 'FORBIDDEN',
      message: 'this message was not sent: it contains a banned term',
      status: 403,
    });
    // Quoted, not translated: the server is the only thing that knows what it
    // refused, and a paraphrase would be a different message (FR-7.2).
    expect(failure).toEqual({
      reason: { text: 'this message was not sent: it contains a banned term' },
      retryable: false,
    });
  });

  it('a block refusal says the neutral sentence, not the server message, and is not retryable (D-120)', () => {
    const failure = describeSendFailure({
      code: 'FORBIDDEN',
      message: 'blocked',
      status: 403,
      detail: { reason: 'BLOCKED' },
    });
    expect(failure).toEqual({ reason: { key: 'people.blockedNotice' }, retryable: false });
  });

  it('an invalid request is not retryable either', () => {
    expect(describeSendFailure({ code: 'INVALID', message: 'body is empty', status: 400 }).retryable).toBe(
      false,
    );
  });

  it('a request that never reached the server can be retried', () => {
    expect(describeSendFailure({ code: 'NETWORK', message: 'Could not reach the server.' })).toEqual({
      reason: { key: 'bubble.failed' },
      retryable: true,
    });
  });

  it.each([500, 503, 401, 408, 429])('status %i can be retried', (status) => {
    expect(describeSendFailure({ code: 'X', message: 'x', status }).retryable).toBe(true);
  });
});
