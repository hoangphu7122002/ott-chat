import { describe, expect, it, vi } from 'vitest';
import { createHttpRetractionClient } from '@moderation/adapters/outbound/http/retraction-client.js';

function fakeFetch(response: { status: number; body?: unknown }) {
  return vi.fn(
    async () =>
      new Response(response.body === undefined ? null : JSON.stringify(response.body), {
        status: response.status,
      }),
  );
}

describe('createHttpRetractionClient', () => {
  it('PATCHes the message with the reason, against the configured chat base URL', async () => {
    const fetchImpl = fakeFetch({ status: 204 });
    const client = createHttpRetractionClient({
      serviceToken: 'test-service-token',
      baseUrl: 'https://chat.internal',
      fetchImpl,
    });

    await client.retract('conv-1', 'msg-1', 'contains a banned term: "idiot"');

    expect(fetchImpl).toHaveBeenCalledWith(
      'https://chat.internal/api/v1/conversations/conv-1/messages/msg-1',
      expect.objectContaining({
        method: 'PATCH',
        headers: expect.objectContaining({ 'content-type': 'application/json' }) as unknown,
        body: JSON.stringify({ reason: 'contains a banned term: "idiot"' }),
      }),
    );
  });

  it('resolves ok on a 2xx response', async () => {
    const client = createHttpRetractionClient({
      serviceToken: 'test-service-token',
      baseUrl: 'https://chat.internal',
      fetchImpl: fakeFetch({ status: 204 }),
    });

    const result = await client.retract('conv-1', 'msg-1', 'reason');

    expect(result).toEqual({ ok: true, value: undefined });
  });

  it('maps a 404 to a NotFound AppError — the endpoint chat has not built yet lands here', async () => {
    const client = createHttpRetractionClient({
      serviceToken: 'test-service-token',
      baseUrl: 'https://chat.internal',
      fetchImpl: fakeFetch({ status: 404 }),
    });

    const result = await client.retract('conv-1', 'msg-1', 'reason');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('NOT_FOUND');
  });

  it('maps any other non-2xx response to an Internal AppError', async () => {
    const client = createHttpRetractionClient({
      serviceToken: 'test-service-token',
      baseUrl: 'https://chat.internal',
      fetchImpl: fakeFetch({ status: 500 }),
    });

    const result = await client.retract('conv-1', 'msg-1', 'reason');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INTERNAL');
  });

  it('maps a network failure (fetch throwing) to an Internal AppError', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('ECONNREFUSED');
    });
    const client = createHttpRetractionClient({
      serviceToken: 'test-service-token',
      baseUrl: 'https://chat.internal',
      fetchImpl,
    });

    const result = await client.retract('conv-1', 'msg-1', 'reason');

    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe('INTERNAL');
  });

  it('gives the call a 10 s timeout signal', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    const fetchImpl = fakeFetch({ status: 204 });
    const client = createHttpRetractionClient({
      serviceToken: 't',
      baseUrl: 'https://chat.internal',
      fetchImpl,
    });

    await client.retract('conv-1', 'msg-1', 'reason');

    expect(timeout).toHaveBeenCalledWith(10_000);
    const init = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect(init.signal).toBeInstanceOf(AbortSignal);
    timeout.mockRestore();
  });

  it('reports a timeout as a failed (retryable) result, not a thrown error or a success', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          // Like real fetch: an already-aborted signal rejects with its reason.
          if (init.signal?.aborted) reject(init.signal.reason);
        }),
    );
    vi.spyOn(AbortSignal, 'timeout').mockReturnValue(
      AbortSignal.abort(new DOMException('timed out', 'TimeoutError')),
    );
    const client = createHttpRetractionClient({
      serviceToken: 't',
      baseUrl: 'https://chat.internal',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });

    const result = await client.retract('conv-1', 'msg-1', 'reason');

    expect(result.ok).toBe(false);
    // moderateMessage treats only NOT_FOUND as done; anything else is retried.
    if (!result.ok) expect(result.error.code).toBe('UNAVAILABLE');
    vi.restoreAllMocks();
  });
});
