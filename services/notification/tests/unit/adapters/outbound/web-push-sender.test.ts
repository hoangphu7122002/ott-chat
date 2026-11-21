import { createECDH, createPublicKey, generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseVapidKeys, vapidAuthorization } from '@notification/adapters/outbound/push/vapid.js';
import {
  createWebPushSender,
  MAX_PAYLOAD_BYTES,
  noopWebPushSender,
  topicFor,
  webPushBody,
} from '@notification/adapters/outbound/push/web-push-sender.js';
import { buildMessagePush, type CallPush } from '@notification/domain/push-message.js';

/** A VAPID pair in the format scripts/gen-vapid.sh prints. */
const vapidPair = () => {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const jwk = privateKey.export({ format: 'jwk' });
  const pub = publicKey.export({ format: 'jwk' });
  return {
    publicKey: Buffer.concat([
      Buffer.from([4]),
      Buffer.from(pub.x ?? '', 'base64url'),
      Buffer.from(pub.y ?? '', 'base64url'),
    ]).toString('base64url'),
    privateKey: jwk.d ?? '',
  };
};
const vapid = vapidPair();

/** A browser: its keys, and a way to read what was sent to it. */
const browser = createECDH('prime256v1');
browser.generateKeys();
const subscription = {
  endpoint: 'https://web.push.apple.com/QGabcdef',
  p256dh: browser.getPublicKey().toString('base64url'),
  auth: Buffer.alloc(16, 3).toString('base64url'),
};

const push = buildMessagePush({
  senderName: 'Ada',
  preview: 'hi',
  conversationId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
  messageId: 'm1',
  showPreview: true,
});

const silent = { error: () => undefined, warn: () => undefined };
type Call = { url: string; init: RequestInit };

const harness = (
  answer: () => Response | Promise<Response>,
  over: Partial<Parameters<typeof createWebPushSender>[0]> = {},
) => {
  const calls: Call[] = [];
  let clock = 1_800_000_000_000;
  let reads = 0;
  const sender = createWebPushSender({
    readVapidKeys: () => {
      reads += 1;
      return Promise.resolve(vapid);
    },
    subject: 'mailto:ops@example.com',
    fetch: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return answer();
    }) as typeof fetch,
    now: () => clock,
    log: silent,
    ...over,
  });
  return { sender, calls, reads: () => reads, advance: (ms: number) => (clock += ms) };
};

const status = (code: number): Response => new Response(null, { status: code });

describe('VAPID (RFC 8292)', () => {
  it('signs an ES256 JWT a push service can verify with the public key, for the endpoint’s origin', () => {
    const keys = parseVapidKeys(vapid.publicKey, vapid.privateKey);
    expect(keys).not.toBeNull();
    const header = vapidAuthorization(
      keys!,
      'https://web.push.apple.com/QGabc?x=1',
      'mailto:ops@example.com',
      1_800_000_000_000,
    );

    const [, rest] = header.split('vapid t=');
    const [jwt, k] = (rest ?? '').split(', k=');
    expect(k).toBe(vapid.publicKey);
    const [h, c, sig] = (jwt ?? '').split('.');
    expect(JSON.parse(Buffer.from(h ?? '', 'base64url').toString())).toEqual({ typ: 'JWT', alg: 'ES256' });
    expect(JSON.parse(Buffer.from(c ?? '', 'base64url').toString())).toEqual({
      aud: 'https://web.push.apple.com',
      exp: 1_800_000_000 + 12 * 3600,
      sub: 'mailto:ops@example.com',
    });
    const point = Buffer.from(vapid.publicKey, 'base64url');
    const publicKey = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: point.subarray(1, 33).toString('base64url'),
        y: point.subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
    const signature = Buffer.from(sig ?? '', 'base64url');
    expect(signature).toHaveLength(64); // r||s, not DER
    expect(
      verify('sha256', Buffer.from(`${h}.${c}`), { key: publicKey, dsaEncoding: 'ieee-p1363' }, signature),
    ).toBe(true);
  });

  it.each([
    ['not base64url', ['not base64!', 'x']],
    ['the wrong sizes', ['AAAA', 'AAAA']],
    ['a swapped pair', [vapid.privateKey, vapid.publicKey]],
  ])('refuses keys that are %s', (_name, [pub, priv]) => {
    expect(parseVapidKeys(pub ?? '', priv ?? '')).toBeNull();
  });
});

describe('createWebPushSender (D-191)', () => {
  it('POSTs one encrypted message with VAPID, TTL one day, urgency high and a topic', async () => {
    const h = harness(() => status(201));

    expect(await h.sender.send(subscription, push)).toBe('sent');

    expect(h.calls).toHaveLength(1);
    const { url, init } = h.calls[0] as Call;
    expect(url).toBe(subscription.endpoint);
    expect(init.method).toBe('POST');
    const headers = init.headers as Record<string, string>;
    expect(headers['authorization']).toMatch(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=/);
    expect(headers['content-encoding']).toBe('aes128gcm');
    expect(headers['ttl']).toBe('86400');
    expect(headers['urgency']).toBe('high');
    expect(headers['topic']).toBe('0190a1b2c3d47e5f8a9b0c1d2e3f4a5b');
    expect(headers['topic']).toHaveLength(32);
    expect((init.body as Uint8Array).length).toBeLessThanOrEqual(4096);
  });

  it('the body decrypts to the same notification content FCM carries', async () => {
    const h = harness(() => status(201));
    await h.sender.send(subscription, push);
    expect(JSON.parse(webPushBody(push).toString())).toEqual({
      type: 'message',
      title: 'Ada',
      body: 'hi',
      tag: push.tag,
      data: { type: 'message', conversationId: push.tag, messageId: 'm1' },
    });
  });

  it.each([
    [201, 'sent'],
    [202, 'sent'],
    [404, 'unregistered'],
    [410, 'unregistered'],
    [429, 'retry'],
    [500, 'retry'],
    [503, 'retry'],
    [413, 'rejected'],
    [400, 'rejected'],
    [401, 'rejected'],
    [403, 'rejected'],
  ])('maps a %i from the push service to %s', async (code, outcome) => {
    const h = harness(() => status(code));
    expect(await h.sender.send(subscription, push)).toBe(outcome);
  });

  it('treats a network failure as transient', async () => {
    const h = harness(() => Promise.reject(new Error('socket hang up')));
    expect(await h.sender.send(subscription, push)).toBe('retry');
  });

  it('asks the reader on every send (it caches, so a rotated pair is picked up) and parses a pair once', async () => {
    const h = harness(() => status(201));
    await h.sender.send(subscription, push);
    await h.sender.send(subscription, push);
    expect(h.reads()).toBe(2);
    expect(h.calls).toHaveLength(2);
  });

  it('is a no-op (skipped) with no keys configured, and asks again a minute later', async () => {
    let configured = false;
    const h = harness(() => status(201), {
      readVapidKeys: () =>
        configured
          ? Promise.resolve(vapid)
          : Promise.reject(new Error('ssm parameter /x/vapid-public unreadable: ParameterNotFound')),
    });

    expect(await h.sender.send(subscription, push)).toBe('skipped');
    expect(h.calls).toHaveLength(0);
    configured = true;
    expect(await h.sender.send(subscription, push)).toBe('skipped'); // inside the minute
    h.advance(61_000);
    expect(await h.sender.send(subscription, push)).toBe('sent');
  });

  it('retries when the key store itself is failing, rather than dropping the push', async () => {
    const h = harness(() => status(201), {
      readVapidKeys: () =>
        Promise.reject(new Error('ssm parameter /x/vapid-public unreadable: ThrottlingException')),
    });
    expect(await h.sender.send(subscription, push)).toBe('retry');
  });

  it('skips on keys that are not a P-256 pair, and on a missing or malformed subject', async () => {
    const badKeys = harness(() => status(201), {
      readVapidKeys: () => Promise.resolve({ publicKey: 'AAAA', privateKey: 'AAAA' }),
    });
    expect(await badKeys.sender.send(subscription, push)).toBe('skipped');

    for (const subject of [undefined, '', 'ops@example.com', 'http://insecure.example']) {
      const h = harness(() => status(201), { subject });
      expect(await h.sender.send(subscription, push)).toBe('skipped');
      expect(h.calls).toHaveLength(0);
    }
  });

  it('refuses to send a payload over 3.5 KB', async () => {
    const h = harness(() => status(201));
    const huge = { ...push, title: 'x'.repeat(MAX_PAYLOAD_BYTES) };
    expect(await h.sender.send(subscription, huge)).toBe('rejected');
    expect(h.calls).toHaveLength(0);
  });

  it('reports a subscription whose key is not on the curve as dead, without calling out', async () => {
    const h = harness(() => status(201));
    const broken = {
      ...subscription,
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)]).toString('base64url'),
    };
    expect(await h.sender.send(broken, push)).toBe('unregistered');
    expect(h.calls).toHaveLength(0);
  });

  it('does not log the endpoint, keys or message', async () => {
    const lines: string[] = [];
    const h = harness(() => status(403), {
      log: {
        error: (...a: unknown[]) => lines.push(a.join(' ')),
        warn: (...a: unknown[]) => lines.push(a.join(' ')),
      },
    });
    await h.sender.send(subscription, push);
    const text = lines.join('\n');
    expect(text).toContain('403');
    for (const secret of [
      subscription.endpoint,
      subscription.p256dh,
      subscription.auth,
      vapid.privateKey,
      'Ada',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('refuses call payloads (phase C) and the noop sender skips', async () => {
    const h = harness(() => status(201));
    const call: CallPush = { type: 'call', callId: 'k1', conversationId: 'c1', callerName: 'Ada' };
    expect(await h.sender.send(subscription, call)).toBe('rejected');
    expect(await noopWebPushSender.send(subscription, push)).toBe('skipped');
  });
});

describe('topicFor (RFC 8030 §5.4)', () => {
  it('turns a UUID into its 32 hex digits', () => {
    expect(topicFor('0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b')).toBe('0190a1b2c3d47e5f8a9b0c1d2e3f4a5b');
  });
  it('hashes anything that does not fit to a valid topic', () => {
    const topic = topicFor('a conversation id with spaces and é that is far too long to be a topic');
    expect(topic).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  // D-193 — each kind collapses on its own topic, and the body carries what a tap needs.
  it('gives a mention a topic of its own, so it never replaces the plain message pending beside it', async () => {
    const mention = buildMessagePush({
      senderName: 'Ada',
      preview: 'hi',
      conversationId: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
      messageId: 'm1',
      showPreview: true,
      kind: 'mention',
    });
    const h = harness(() => status(201));

    await h.sender.send(subscription, push);
    await h.sender.send(subscription, mention);

    const [plain, mentioned] = h.calls.map((c) => (c.init.headers as Record<string, string>)['topic']);
    expect(plain).not.toBe(mentioned);
    expect(mentioned).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(JSON.parse(webPushBody(mention).toString())).toMatchObject({
      type: 'mention',
      tag: 'mention:0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4a5b',
      data: { type: 'mention', messageId: 'm1' },
    });
  });
});
