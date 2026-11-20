import { describe, expect, it } from 'vitest';
import {
  createSafeFetcher,
  MAX_BODY_BYTES,
  MAX_REDIRECTS,
  type PinnedRequest,
  type Transport,
  type TransportResponse,
} from '@chat/adapters/outbound/link-preview/safe-fetcher.js';

/**
 * The SSRF rules (FR-5.16, D-178), proved against a fake resolver and a fake transport — no
 * network. What each test pins is a *decision the fetcher makes before any byte moves*: whether the
 * transport is called at all, and with which address.
 */

type Answer = TransportResponse | ((request: PinnedRequest) => TransportResponse);

const page = (html = '<title>ok</title>'): TransportResponse => ({
  kind: 'page',
  status: 200,
  contentType: 'text/html; charset=utf-8',
  html,
});
const redirect = (location: string | null, status = 302): TransportResponse => ({
  kind: 'redirect',
  status,
  location,
});

const build = (options: {
  dns: Record<string, readonly string[] | Error | (() => readonly string[])>;
  responses: Record<string, Answer>;
}) => {
  const resolved: string[] = [];
  const requests: PinnedRequest[] = [];
  const transport: Transport = {
    async request(request) {
      requests.push(request);
      const answer = options.responses[request.target.href];
      if (answer === undefined) throw new Error(`unexpected request to ${request.target.href}`);
      return typeof answer === 'function' ? answer(request) : answer;
    },
  };
  const fetcher = createSafeFetcher({
    transport,
    async resolve(hostname) {
      resolved.push(hostname);
      const entry = options.dns[hostname];
      if (entry === undefined) throw new Error('ENOTFOUND');
      if (entry instanceof Error) throw entry;
      return typeof entry === 'function' ? entry() : entry;
    },
  });
  return { fetcher, resolved, requests };
};

const fetchOk = async (fetcher: ReturnType<typeof build>['fetcher'], url: string) => {
  const result = await fetcher.fetchHtml(url);
  if (!result.ok) throw new Error('the fetcher must answer ok(null), never an error');
  return result.value;
};

describe('safe fetcher — the first request', () => {
  it('fetches a public host, connecting to the address it validated', async () => {
    const { fetcher, requests } = build({
      dns: { 'example.com': ['93.184.216.34'] },
      responses: { 'https://example.com/a': page('<title>hi</title>') },
    });
    expect(await fetchOk(fetcher, 'https://example.com/a')).toEqual({
      html: '<title>hi</title>',
      finalUrl: 'https://example.com/a',
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]?.address).toBe('93.184.216.34');
    expect(requests[0]?.maxBodyBytes).toBe(MAX_BODY_BYTES);
  });

  it.each([
    ['http://127.0.0.1/', 'loopback literal'],
    ['http://localhost/', 'localhost resolves to loopback'],
    ['http://169.254.169.254/latest/meta-data/', 'instance metadata'],
    ['http://169.254.170.2/v2/credentials/x', 'container credentials endpoint'],
    ['http://10.0.0.5/', 'private literal'],
    ['http://192.168.1.1/', 'private literal'],
    ['http://[::1]/', 'IPv6 loopback literal'],
    ['http://[::ffff:127.0.0.1]/', 'IPv4-mapped loopback literal'],
    ['http://[::ffff:169.254.169.254]/', 'IPv4-mapped metadata literal'],
    ['http://[fd00::1]/', 'unique-local literal'],
    ['http://2130706433/', 'decimal loopback'],
    ['http://0x7f000001/', 'hex loopback'],
    ['http://0177.0.0.1/', 'octal loopback'],
    ['http://127.1/', 'short loopback'],
    ['http://0/', 'zero host'],
  ])('never connects to %s (%s)', async (url) => {
    const { fetcher, requests } = build({ dns: { localhost: ['127.0.0.1', '::1'] }, responses: {} });
    expect(await fetchOk(fetcher, url)).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it.each([
    'file:///etc/passwd',
    'ftp://example.com/',
    'gopher://example.com/',
    'http://example.com:8080/',
    'http://u:p@example.com/',
  ])('refuses %s before resolving anything', async (url) => {
    const { fetcher, requests, resolved } = build({
      dns: { 'example.com': ['93.184.216.34'] },
      responses: {},
    });
    expect(await fetchOk(fetcher, url)).toBeNull();
    expect(requests).toHaveLength(0);
    expect(resolved).toHaveLength(0);
  });

  it('refuses a name that resolves to a private address', async () => {
    const { fetcher, requests } = build({ dns: { 'internal.example': ['10.1.2.3'] }, responses: {} });
    expect(await fetchOk(fetcher, 'http://internal.example/')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('refuses a name that resolves to the metadata address', async () => {
    const { fetcher, requests } = build({ dns: { 'metadata.example': ['169.254.169.254'] }, responses: {} });
    expect(await fetchOk(fetcher, 'http://metadata.example/')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('refuses when ANY of the records is not public: an attacker publishes a mix', async () => {
    const { fetcher, requests } = build({
      dns: { 'mixed.example': ['93.184.216.34', '127.0.0.1'] },
      responses: { 'http://mixed.example/': page() },
    });
    expect(await fetchOk(fetcher, 'http://mixed.example/')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('refuses a name with an IPv4-mapped IPv6 record that points inward', async () => {
    const { fetcher, requests } = build({
      dns: { 'sneaky.example': ['2606:4700:4700::1111', '::ffff:127.0.0.1'] },
      responses: {},
    });
    expect(await fetchOk(fetcher, 'http://sneaky.example/')).toBeNull();
    expect(requests).toHaveLength(0);
  });

  it('answers "no preview" for a name that does not resolve, or resolves to nothing', async () => {
    const { fetcher } = build({
      dns: { 'empty.example': [], 'dead.example': new Error('ENOTFOUND') },
      responses: {},
    });
    expect(await fetchOk(fetcher, 'http://empty.example/')).toBeNull();
    expect(await fetchOk(fetcher, 'http://dead.example/')).toBeNull();
    expect(await fetchOk(fetcher, 'http://unknown.example/')).toBeNull();
  });

  it('prefers an IPv4 address when a name has both', async () => {
    const { fetcher, requests } = build({
      dns: { 'dual.example': ['2606:4700:4700::1111', '93.184.216.34'] },
      responses: { 'http://dual.example/': page() },
    });
    await fetchOk(fetcher, 'http://dual.example/');
    expect(requests[0]?.address).toBe('93.184.216.34');
  });
});

describe('safe fetcher — DNS rebinding', () => {
  it('resolves once per hop and hands the transport the validated address, so a later answer cannot steer the connection', async () => {
    let calls = 0;
    const { fetcher, requests, resolved } = build({
      // First answer public, any further answer private — the classic rebinding record.
      dns: { 'rebind.example': () => (calls++ === 0 ? ['93.184.216.34'] : ['127.0.0.1']) },
      responses: { 'http://rebind.example/': page() },
    });
    expect(await fetchOk(fetcher, 'http://rebind.example/')).not.toBeNull();
    expect(resolved).toEqual(['rebind.example']);
    expect(requests).toHaveLength(1);
    expect(requests[0]?.address).toBe('93.184.216.34');
  });

  it('a name that is public at the first hop and private on the redirect back to it is refused at that hop', async () => {
    let calls = 0;
    const { fetcher, requests } = build({
      dns: {
        'rebind.example': () => (calls++ === 0 ? ['93.184.216.34'] : ['10.0.0.1']),
      },
      responses: { 'http://rebind.example/start': redirect('http://rebind.example/again') },
    });
    expect(await fetchOk(fetcher, 'http://rebind.example/start')).toBeNull();
    expect(requests.map((r) => r.target.href)).toEqual(['http://rebind.example/start']);
  });
});

describe('safe fetcher — redirects', () => {
  it('follows a redirect to another public host, re-validating it', async () => {
    const { fetcher, requests, resolved } = build({
      dns: { 'a.example': ['93.184.216.34'], 'b.example': ['93.184.216.35'] },
      responses: {
        'http://a.example/': redirect('https://b.example/final'),
        'https://b.example/final': page('<title>b</title>'),
      },
    });
    expect(await fetchOk(fetcher, 'http://a.example/')).toEqual({
      html: '<title>b</title>',
      finalUrl: 'https://b.example/final',
    });
    expect(resolved).toEqual(['a.example', 'b.example']);
    expect(requests.map((r) => r.address)).toEqual(['93.184.216.34', '93.184.216.35']);
  });

  it('resolves a relative Location against the hop that returned it', async () => {
    const { fetcher } = build({
      dns: { 'a.example': ['93.184.216.34'] },
      responses: {
        'http://a.example/x/y': redirect('../z'),
        'http://a.example/z': page('<title>z</title>'),
      },
    });
    expect((await fetchOk(fetcher, 'http://a.example/x/y'))?.finalUrl).toBe('http://a.example/z');
  });

  it.each([
    ['http://169.254.169.254/latest/meta-data/', 'the metadata address'],
    ['http://127.0.0.1/admin', 'loopback'],
    ['http://localhost:8080/', 'a port that is not 80/443'],
    ['http://[::1]/', 'IPv6 loopback'],
    ['http://[::ffff:a9fe:a9fe]/', 'mapped metadata'],
    ['http://2852039166/', 'metadata as a decimal number'],
    ['http://10.0.0.1/', 'a private address'],
    ['file:///etc/passwd', 'a file URL'],
    ['gopher://127.0.0.1:6379/_FLUSHALL', 'gopher'],
    ['ftp://example.com/', 'ftp'],
    ['http://user:pw@public.example/', 'credentials'],
  ])('refuses a redirect to %s (%s) and never connects there', async (target) => {
    const { fetcher, requests } = build({
      dns: { 'public.example': ['93.184.216.34'] },
      responses: { 'http://public.example/go': redirect(target) },
    });
    expect(await fetchOk(fetcher, 'http://public.example/go')).toBeNull();
    expect(requests.map((r) => r.target.href)).toEqual(['http://public.example/go']);
  });

  it('refuses a redirect to a name that resolves to a private address (redirect-to-internal via DNS)', async () => {
    const { fetcher, requests } = build({
      dns: { 'public.example': ['93.184.216.34'], 'evil.example': ['192.168.0.10'] },
      responses: { 'http://public.example/go': redirect('http://evil.example/') },
    });
    expect(await fetchOk(fetcher, 'http://public.example/go')).toBeNull();
    expect(requests).toHaveLength(1);
  });

  it('refuses a redirect that bounces through a public host to an internal one', async () => {
    const { fetcher, requests } = build({
      dns: { 'a.example': ['93.184.216.34'], 'b.example': ['93.184.216.35'] },
      responses: {
        'http://a.example/': redirect('http://b.example/'),
        'http://b.example/': redirect('http://169.254.169.254/'),
      },
    });
    expect(await fetchOk(fetcher, 'http://a.example/')).toBeNull();
    expect(requests.map((r) => r.target.hostname)).toEqual(['a.example', 'b.example']);
  });

  it(`follows at most ${MAX_REDIRECTS} redirects`, async () => {
    const dns = { 'h.example': ['93.184.216.34'] };
    const chain = (length: number) => {
      const responses: Record<string, Answer> = {};
      for (let i = 0; i < length; i += 1)
        responses[`http://h.example/${i}`] = redirect(`http://h.example/${i + 1}`);
      responses[`http://h.example/${length}`] = page('<title>end</title>');
      return responses;
    };

    const three = build({ dns, responses: chain(MAX_REDIRECTS) });
    expect(await fetchOk(three.fetcher, 'http://h.example/0')).not.toBeNull();
    expect(three.requests).toHaveLength(MAX_REDIRECTS + 1);

    const four = build({ dns, responses: chain(MAX_REDIRECTS + 1) });
    expect(await fetchOk(four.fetcher, 'http://h.example/0')).toBeNull();
    expect(four.requests).toHaveLength(MAX_REDIRECTS + 1);
  });

  it('answers "no preview" for a redirect with no Location, and for a redirect loop', async () => {
    const { fetcher } = build({
      dns: { 'h.example': ['93.184.216.34'] },
      responses: {
        'http://h.example/none': redirect(null),
        'http://h.example/loop': redirect('http://h.example/loop'),
      },
    });
    expect(await fetchOk(fetcher, 'http://h.example/none')).toBeNull();
    expect(await fetchOk(fetcher, 'http://h.example/loop')).toBeNull();
  });
});

describe('safe fetcher — what a page may be', () => {
  const one = (response: TransportResponse) =>
    build({ dns: { 'h.example': ['93.184.216.34'] }, responses: { 'http://h.example/': response } });

  it('accepts text/html and application/xhtml+xml, with a charset', async () => {
    for (const contentType of ['text/html', 'TEXT/HTML; charset=iso-8859-1', 'application/xhtml+xml']) {
      const { fetcher } = one({ kind: 'page', status: 200, contentType, html: '<title>t</title>' });
      expect(await fetchOk(fetcher, 'http://h.example/')).not.toBeNull();
    }
  });

  it.each([
    'application/json',
    'image/png',
    'text/plain',
    'application/pdf',
    'text/html-evil',
    '',
    'video/mp4',
  ])('refuses the content type %j', async (contentType) => {
    const { fetcher } = one({ kind: 'page', status: 200, contentType, html: '<title>t</title>' });
    expect(await fetchOk(fetcher, 'http://h.example/')).toBeNull();
  });

  it.each([404, 500, 400, 199])('refuses status %i', async (status) => {
    const { fetcher } = one({ kind: 'page', status, contentType: 'text/html', html: '<title>t</title>' });
    expect(await fetchOk(fetcher, 'http://h.example/')).toBeNull();
  });

  it('answers "no preview" when the transport refuses, fails or rejects', async () => {
    expect(await fetchOk(one({ kind: 'refused' }).fetcher, 'http://h.example/')).toBeNull();
    const failing = createSafeFetcher({
      resolve: async () => ['93.184.216.34'],
      transport: {
        async request() {
          throw new Error('ECONNRESET');
        },
      },
    });
    expect(await failing.fetchHtml('http://h.example/')).toEqual({ ok: true, value: null });
  });
});

describe('safe fetcher — the 3 s deadline', () => {
  it('aborts a transport that never answers, and answers "no preview"', async () => {
    const fetcher = createSafeFetcher({
      timeoutMs: 20,
      resolve: async () => ['93.184.216.34'],
      transport: {
        request: (request) =>
          new Promise((_resolve, reject) => {
            request.signal.addEventListener('abort', () => reject(new Error('aborted')));
          }),
      },
    });
    const started = Date.now();
    expect(await fetcher.fetchHtml('http://h.example/')).toEqual({ ok: true, value: null });
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it('one deadline covers every hop, not one per hop', async () => {
    const signals: AbortSignal[] = [];
    const fetcher = createSafeFetcher({
      resolve: async () => ['93.184.216.34'],
      transport: {
        async request(request) {
          signals.push(request.signal);
          return signals.length < 3 ? redirect(`http://h.example/${signals.length}`) : page();
        },
      },
    });
    await fetcher.fetchHtml('http://h.example/');
    expect(signals).toHaveLength(3);
    expect(new Set(signals).size).toBe(1);
  });
});
