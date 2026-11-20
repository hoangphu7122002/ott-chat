import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createNodeTransport } from '@chat/adapters/outbound/link-preview/node-transport.js';
import { createSafeFetcher } from '@chat/adapters/outbound/link-preview/safe-fetcher.js';

/**
 * The real transport, against a real socket on loopback. Loopback is exactly what the production
 * transport refuses, so these tests inject "everything is allowed" (`createNodeTransport`'s one
 * parameter) — except the first, which uses the real policy and proves the refusal.
 */

let server: Server;
let port: number;
const seen: { host: string | undefined; path: string | undefined; headers: Record<string, unknown> }[] = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    seen.push({ host: req.headers.host, path: req.url, headers: req.headers });
    if (req.url === '/redirect') {
      res.writeHead(302, { location: 'http://127.0.0.1:1/never-followed' });
      res.end('<title>should not be read</title>');
    } else if (req.url === '/json') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('{"title":"x"}');
    } else if (req.url === '/big') {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.write('<head><title>Big</title></head>');
      res.write('x'.repeat(2 * 1024 * 1024));
      res.end();
    } else if (req.url === '/gzip') {
      res.writeHead(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' });
      res.end('not really gzip');
    } else if (req.url === '/latin1') {
      res.writeHead(200, { 'content-type': 'text/html; charset=iso-8859-1' });
      res.end(Buffer.from('<title>caf\xe9</title>', 'latin1'));
    } else {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      res.end('<html><head><title>Hello</title></head><body>body</body></html>');
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as AddressInfo).port;
});

afterAll(() => {
  server.close();
});

describe('node transport (FR-5.16, D-178)', () => {
  it('destroys the request when the socket connects to a non-public address (defence in depth)', async () => {
    // Production policy: loopback is refused even if the fetcher's own check were bypassed. The
    // server below IS listening, so a rejection here is the policy, not "connection refused".
    const before = seen.length;
    await expect(
      createNodeTransport().request({
        target: { href: `http://pinned.invalid:${port}/`, protocol: 'http:', hostname: 'pinned.invalid' },
        address: '127.0.0.1',
        signal: new AbortController().signal,
        maxBodyBytes: 1024,
      }),
    ).rejects.toThrow(/non-public/);
    expect(seen.length).toBe(before);
  });

  it('connects to the pinned address whatever the URL host says, keeping the Host header', async () => {
    // `no-such-host.invalid` cannot resolve: reaching the server proves the connection used the pinned address.
    // The port is not 80, so go through the transport directly rather than `parseLinkTarget`.
    const response = await createNodeTransport(() => true).request({
      target: {
        href: `http://no-such-host.invalid:${port}/page`,
        protocol: 'http:',
        hostname: 'no-such-host.invalid',
      },
      address: '127.0.0.1',
      signal: new AbortController().signal,
      maxBodyBytes: 512 * 1024,
    });
    expect(response).toMatchObject({ kind: 'page', status: 200 });
    expect(response.kind === 'page' && response.html).toContain('<title>Hello</title>');
    const last = seen[seen.length - 1];
    expect(last?.host).toBe(`no-such-host.invalid:${port}`);
    expect(last?.headers['accept-encoding']).toBe('identity');
    expect(last?.headers['cookie']).toBeUndefined();
    expect(last?.headers['authorization']).toBeUndefined();
  });

  const direct = (path: string, maxBodyBytes = 512 * 1024, signal = new AbortController().signal) =>
    createNodeTransport(() => true).request({
      target: { href: `http://pinned.invalid:${port}${path}`, protocol: 'http:', hostname: 'pinned.invalid' },
      address: '127.0.0.1',
      signal,
      maxBodyBytes,
    });

  it('reports a redirect without following it or reading its body', async () => {
    expect(await direct('/redirect')).toEqual({
      kind: 'redirect',
      status: 302,
      location: 'http://127.0.0.1:1/never-followed',
    });
  });

  it('refuses a page whose type is not HTML', async () => {
    expect(await direct('/json')).toEqual({ kind: 'refused' });
  });

  it('refuses a compressed body: Accept-Encoding is identity, so a bomb cannot be inflated', async () => {
    expect(await direct('/gzip')).toEqual({ kind: 'refused' });
  });

  it('reads at most the cap, and stops at the end of the head', async () => {
    const response = await direct('/big', 64);
    expect(response.kind).toBe('page');
    if (response.kind !== 'page') return;
    expect(response.html.length).toBeLessThanOrEqual(64);
    const early = await direct('/big', 512 * 1024);
    expect(early.kind === 'page' && early.html.length).toBeLessThan(200 * 1024);
    expect(early.kind === 'page' && early.html).toContain('<title>Big</title>');
  });

  it('decodes the charset the page declares', async () => {
    const response = await direct('/latin1');
    expect(response.kind === 'page' && response.html).toContain('café');
  });

  it('is aborted by the signal', async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(direct('/', 1024, controller.signal)).rejects.toThrow();
  });

  it('the fetcher end to end: public-looking name, pinned loopback address allowed only by the test transport', async () => {
    const fetcher = createSafeFetcher({
      resolve: async () => ['93.184.216.34'], // validated as public; the fake transport below ignores the address
      transport: {
        request: (request) =>
          createNodeTransport(() => true).request({
            ...request,
            address: '127.0.0.1',
            target: { ...request.target, href: `http://pinned.invalid:${port}/` },
          }),
      },
    });
    const result = await fetcher.fetchHtml('http://example.test/');
    expect(result.ok && result.value?.html).toContain('<title>Hello</title>');
  });
});
