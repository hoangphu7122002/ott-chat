import { describe, expect, it } from 'vitest';
import { handleRequest, setInternalErrorReporter, type HttpApp } from '@ott/platform/http';

const appThatThrows = (error: unknown): HttpApp<object> => ({
  basePath: '/api/v1',
  routes: [
    {
      method: 'get',
      path: '/boom',
      handler: () => {
        throw error;
      },
    },
  ],
});

const get = (app: HttpApp<object>) =>
  handleRequest(app, {}, { method: 'GET', path: '/api/v1/boom', headers: {}, query: {}, body: undefined });

describe('handleRequest — what escapes a handler', () => {
  it('answers a connection failure with 503 UNAVAILABLE and Retry-After', async () => {
    const response = await get(appThatThrows(Object.assign(new Error('x'), { code: 'ECONNREFUSED' })));
    expect(response.status).toBe(503);
    expect(response.headers).toEqual({ 'retry-after': '2' });
    expect(response.body).toMatchObject({ error: { code: 'UNAVAILABLE' } });
  });

  it('still answers anything else with 500 INTERNAL', async () => {
    setInternalErrorReporter(() => undefined);
    const response = await get(appThatThrows(Object.assign(new Error('x'), { code: '23505' })));
    expect(response.status).toBe(500);
    expect(response.body).toMatchObject({ error: { code: 'INTERNAL' } });
  });
});
