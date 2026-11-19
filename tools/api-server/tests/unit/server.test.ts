import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import type { HttpApp } from '@ott/platform/http';
import { createApiServer, serviceMount, type ApiServer } from '@api-server/server.js';

interface Deps {
  readonly name: string;
}

const app: HttpApp<Deps> = {
  basePath: '/api/v1',
  routes: [
    { method: 'get', path: '/me', handler: async (deps) => ({ status: 200, body: { who: deps.name } }) },
    {
      method: 'post',
      path: '/echo',
      handler: async (_deps, request) => ({ status: 201, body: { got: request.body, q: request.query } }),
    },
    {
      method: 'get',
      path: '/boom',
      handler: async () => {
        throw new Error('boom');
      },
    },
  ],
};

let running: ApiServer | undefined;

async function start(): Promise<string> {
  const seen: unknown[] = [];
  running = createApiServer({
    mounts: [serviceMount(app, { name: 'ada' }, (cause) => seen.push(cause))],
    onUnexpected: (cause) => seen.push(cause),
  });
  await new Promise<void>((resolve) => running!.server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(running.server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  await running?.drain();
  running = undefined;
});

describe('api server', () => {
  it('answers /healthz without a mount or a database', async () => {
    const base = await start();
    const res = await fetch(`${base}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: 'ok' });
  });

  it('routes through handleRequest to the mount that owns the path', async () => {
    const base = await start();
    const res = await fetch(`${base}/api/v1/me`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ who: 'ada' });
  });

  it('parses a JSON body and joins a repeated query key', async () => {
    const base = await start();
    const res = await fetch(`${base}/api/v1/echo?a=1&a=2`, {
      method: 'POST',
      body: JSON.stringify({ x: 1 }),
      headers: { 'content-type': 'application/json' },
    });
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ got: { x: 1 }, q: { a: '1,2' } });
  });

  it('answers 400 for a body that is not JSON, and 404 for an unknown route', async () => {
    const base = await start();
    const bad = await fetch(`${base}/api/v1/echo`, { method: 'POST', body: '{nope' });
    expect(bad.status).toBe(400);
    const unknown = await fetch(`${base}/api/v1/nothing`);
    expect(unknown.status).toBe(404);
  });

  it('turns a throwing handler into a 500 envelope with no detail', async () => {
    const base = await start();
    const res = await fetch(`${base}/api/v1/boom`);
    expect(res.status).toBe(500);
    expect(JSON.stringify(await res.json())).not.toContain('boom');
  });

  it('stops accepting connections once drained', async () => {
    const base = await start();
    await running!.drain();
    await expect(fetch(`${base}/healthz`)).rejects.toThrow();
  });
});
