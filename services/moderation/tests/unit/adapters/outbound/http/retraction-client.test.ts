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
});
