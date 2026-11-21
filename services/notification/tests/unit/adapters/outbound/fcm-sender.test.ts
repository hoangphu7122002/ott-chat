import { generateKeyPairSync, verify } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createFcmSender, noopPushSender } from '@notification/adapters/outbound/push/fcm-sender.js';
import { parseServiceAccount, signAssertion } from '@notification/adapters/outbound/push/service-account.js';
import {
  buildFriendRequestPush,
  buildGroupAddedPush,
  buildMessagePush,
  buildReactionPush,
  type CallPush,
} from '@notification/domain/push-message.js';

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const serviceAccountJson = JSON.stringify({
  type: 'service_account',
  project_id: 'ott-test',
  client_email: 'push@ott-test.iam.gserviceaccount.com',
  private_key: privatePem,
});

const push = buildMessagePush({
  senderName: 'Ada',
  preview: 'hi',
  conversationId: 'c1',
  messageId: 'm1',
  showPreview: true,
});

type Call = { url: string; init: RequestInit };
const silent = { error: () => undefined, warn: () => undefined };

const respond = (status: number, body: unknown = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/** Answers the token endpoint with a token and every FCM call with `fcm()`. */
const harness = (fcm: () => Response | Promise<Response>, tokenResponse?: () => Response) => {
  const calls: Call[] = [];
  let clock = 1_800_000_000_000;
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    if (String(url).startsWith('https://oauth2.googleapis.com/')) {
      return tokenResponse?.() ?? respond(200, { access_token: 'ya29.token', expires_in: 3600 });
    }
    return fcm();
  }) as typeof fetch;
  const sender = createFcmSender({
    readServiceAccountJson: () => Promise.resolve(serviceAccountJson),
    fetch: fetchImpl,
    now: () => clock,
    log: silent,
  });
  return {
    sender,
    calls,
    advance: (ms: number) => {
      clock += ms;
    },
    fcmCalls: () => calls.filter((c) => c.url.includes('fcm.googleapis.com')),
    tokenCalls: () => calls.filter((c) => c.url.includes('oauth2.googleapis.com')),
  };
};

describe('service account JWT (D-189)', () => {
  it('signs an RS256 assertion Google can verify with the public key, scoped to FCM', () => {
    const account = parseServiceAccount(serviceAccountJson);
    if (account === null) throw new Error('did not parse');

    const jwt = signAssertion(account, 1_800_000_000_000);

    const [header, claims, signature] = jwt.split('.');
    expect(JSON.parse(Buffer.from(header ?? '', 'base64url').toString())).toEqual({
      alg: 'RS256',
      typ: 'JWT',
    });
    expect(JSON.parse(Buffer.from(claims ?? '', 'base64url').toString())).toEqual({
      iss: 'push@ott-test.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: 1_800_000_000,
      exp: 1_800_003_600,
    });
    const ok = verify(
      'RSA-SHA256',
      Buffer.from(`${header}.${claims}`),
      publicKey,
      Buffer.from(signature ?? '', 'base64url'),
    );
    expect(ok).toBe(true);
  });

  it('refuses text that is not a service-account key, without throwing', () => {
    expect(parseServiceAccount('not json')).toBeNull();
    expect(parseServiceAccount('{"project_id":"x"}')).toBeNull();
    expect(
      parseServiceAccount(JSON.stringify({ project_id: 'x', client_email: 'e', private_key: 'junk' })),
    ).toBeNull();
  });
});

describe('createFcmSender', () => {
  it('posts the message to the project, with a bearer token, high priority, the tag and the channel', async () => {
    const h = harness(() => respond(200, { name: 'projects/ott-test/messages/1' }));

    const outcome = await h.sender.send('device-token', push);

    expect(outcome).toBe('sent');
    const [call] = h.fcmCalls();
    expect(call?.url).toBe('https://fcm.googleapis.com/v1/projects/ott-test/messages:send');
    expect(new Headers(call?.init.headers).get('authorization')).toBe('Bearer ya29.token');
    expect(JSON.parse(String(call?.init.body))).toEqual({
      message: {
        token: 'device-token',
        notification: { title: 'Ada', body: 'hi' },
        data: { type: 'message', conversationId: 'c1', messageId: 'm1' },
        android: { priority: 'HIGH', ttl: '86400s', notification: { tag: 'c1', channel_id: 'messages' } },
      },
    });
  });

  it('exchanges the signed assertion for a token once and reuses it until it nears expiry', async () => {
    const h = harness(() => respond(200));
    await h.sender.send('t1', push);
    await h.sender.send('t2', push);
    expect(h.tokenCalls()).toHaveLength(1);
    const body = String(h.tokenCalls()[0]?.init.body);
    expect(body).toContain('grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer');

    h.advance(3600_000);
    await h.sender.send('t3', push);
    expect(h.tokenCalls()).toHaveLength(2);
  });

  it('shares one token exchange between concurrent sends', async () => {
    const h = harness(() => respond(200));
    await Promise.all([h.sender.send('a', push), h.sender.send('b', push), h.sender.send('c', push)]);
    expect(h.tokenCalls()).toHaveLength(1);
  });

  it.each([
    [
      '404 UNREGISTERED',
      404,
      { error: { status: 'NOT_FOUND', details: [{ errorCode: 'UNREGISTERED' }] } },
      'unregistered',
    ],
    ['404 with no body', 404, undefined, 'unregistered'],
    [
      '400 INVALID_ARGUMENT naming the token',
      400,
      {
        error: {
          status: 'INVALID_ARGUMENT',
          details: [{ '@type': 'BadRequest', fieldViolations: [{ field: 'message.token' }] }],
        },
      },
      'unregistered',
    ],
    [
      '403 SENDER_ID_MISMATCH',
      403,
      { error: { details: [{ errorCode: 'SENDER_ID_MISMATCH' }] } },
      'unregistered',
    ],
    [
      '400 INVALID_ARGUMENT about the payload',
      400,
      { error: { status: 'INVALID_ARGUMENT', details: [] } },
      'rejected',
    ],
    ['403 without a known code', 403, { error: { status: 'PERMISSION_DENIED' } }, 'rejected'],
    ['429', 429, { error: { status: 'RESOURCE_EXHAUSTED' } }, 'retry'],
    ['500', 500, {}, 'retry'],
    ['503', 503, {}, 'retry'],
  ] as const)('%s -> %s', async (_name, status, body, expected) => {
    const h = harness(() => respond(status, body));
    expect(await h.sender.send('device-token', push)).toBe(expected);
  });

  it('a 401 drops the cached access token and asks for a retry', async () => {
    let first = true;
    const h = harness(() => {
      if (first) {
        first = false;
        return respond(401);
      }
      return respond(200);
    });

    expect(await h.sender.send('t', push)).toBe('retry');
    expect(await h.sender.send('t', push)).toBe('sent');
    expect(h.tokenCalls()).toHaveLength(2);
  });

  it('a network failure or timeout is a retry', async () => {
    const h = harness(() => {
      throw new TypeError('fetch failed');
    });
    expect(await h.sender.send('t', push)).toBe('retry');
  });

  it('Google refusing the key is rejected (config), not retried; Google being down is a retry', async () => {
    expect(
      await harness(
        () => respond(200),
        () => respond(400, { error: 'invalid_grant' }),
      ).sender.send('t', push),
    ).toBe('rejected');
    expect(
      await harness(
        () => respond(200),
        () => respond(503),
      ).sender.send('t', push),
    ).toBe('retry');
  });

  it('is a no-op when the parameter is missing, and remembers it for a minute instead of asking SSM per device', async () => {
    let reads = 0;
    let clock = 0;
    const sender = createFcmSender({
      readServiceAccountJson: () => {
        reads += 1;
        return Promise.reject(
          new Error('ssm parameter /ott-chat/dev/fcm-service-account-json unreadable: ParameterNotFound'),
        );
      },
      fetch: (() => {
        throw new Error('must not call the network');
      }) as unknown as typeof fetch,
      now: () => clock,
      log: silent,
    });

    expect(await sender.send('a', push)).toBe('skipped');
    expect(await sender.send('b', push)).toBe('skipped');
    expect(reads).toBe(1);

    clock += 61_000;
    expect(await sender.send('c', push)).toBe('skipped');
    expect(reads).toBe(2);
  });

  it('is a no-op when the parameter holds something that is not a service-account key', async () => {
    const sender = createFcmSender({
      readServiceAccountJson: () => Promise.resolve('{"hello":"world"}'),
      fetch: (() => {
        throw new Error('must not call the network');
      }) as unknown as typeof fetch,
      log: silent,
    });
    expect(await sender.send('a', push)).toBe('skipped');
  });

  it('a transient failure reading the parameter is a retry, not a skip', async () => {
    const sender = createFcmSender({
      readServiceAccountJson: () =>
        Promise.reject(new Error('ssm parameter x unreadable: ThrottlingException')),
      log: silent,
    });
    expect(await sender.send('a', push)).toBe('retry');
  });

  it('refuses a call payload: phase C is a seam, not a feature', async () => {
    const h = harness(() => respond(200));
    const call: CallPush = { type: 'call', callId: 'x', conversationId: 'c1', callerName: 'Ada' };

    expect(await h.sender.send('t', call)).toBe('rejected');
    expect(h.calls).toHaveLength(0);
  });

  it('never writes a registration token or the key into a log line', async () => {
    const lines: string[] = [];
    const log = { error: (m: string) => lines.push(m), warn: (m: string) => lines.push(m) };
    const sender = createFcmSender({
      readServiceAccountJson: () => Promise.resolve(serviceAccountJson),
      fetch: (async (url: string | URL | Request) =>
        String(url).includes('oauth2')
          ? respond(200, { access_token: 'ya29.secret', expires_in: 3600 })
          : respond(400, { error: { status: 'INVALID_ARGUMENT', details: [] } })) as typeof fetch,
      log,
    });

    await sender.send('SECRET-DEVICE-TOKEN', push);

    expect(lines.length).toBeGreaterThan(0);
    const all = lines.join('\n');
    expect(all).not.toContain('SECRET-DEVICE-TOKEN');
    expect(all).not.toContain('ya29.secret');
    expect(all).not.toContain('PRIVATE KEY');
  });
});

describe('noopPushSender', () => {
  it('skips', async () => {
    expect(await noopPushSender.send('t', push)).toBe('skipped');
  });

  // D-193 — one channel per kind, one tag per thing, a visible notification every time.
  it.each([
    [
      'a mention',
      buildMessagePush({
        senderName: 'Ada',
        preview: 'hi',
        conversationId: 'c1',
        messageId: 'm1',
        showPreview: true,
        kind: 'mention',
      }),
      'mentions',
      'mention:c1',
    ],
    [
      'a reaction',
      buildReactionPush({ reactorName: 'Rae', reaction: 'heart', conversationId: 'c1', messageId: 'm1' }),
      'reactions',
      'reaction:m1',
    ],
    [
      'a friend request',
      buildFriendRequestPush({ fromName: 'Ada', requestId: 'r1', fromUserId: 'u1' }),
      'social',
      'friend-request:r1',
    ],
    [
      'being added to a group',
      buildGroupAddedPush({ actorName: 'Ada', groupName: 'Team', conversationId: 'c1' }),
      'social',
      'group:c1',
    ],
  ])(
    'sends %s on its own Android channel with its own tag, as a visible high-priority message',
    async (_name, payload, channel, tag) => {
      const h = harness(() => respond(200));

      expect(await h.sender.send('device-token', payload)).toBe('sent');

      const message = JSON.parse(String(h.fcmCalls()[0]?.init.body)).message;
      expect(message.android.notification).toEqual({ tag, channel_id: channel });
      expect(message.android.priority).toBe('HIGH');
      // Visible: a title and a body, never a data-only message (FCM demotes those; Safari revokes them).
      expect(message.notification.title).not.toBe('');
      expect(message.notification.body).not.toBe('');
      // No collapse_key: FCM keeps at most four per device and a busy offline phone has more conversations.
      expect(message.android.collapse_key).toBeUndefined();
      expect(message.data.type).toBe(payload.type);
    },
  );
});
