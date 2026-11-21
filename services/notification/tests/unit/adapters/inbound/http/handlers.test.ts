import { describe, expect, it } from 'vitest';
import { fixedClock, ok } from '@ott/kernel';
import { handleRequest, type VerifyAccessToken } from '@ott/platform/http';
import { notificationApp } from '@notification/adapters/inbound/http/routes.js';
import type { NotificationHttpDeps } from '@notification/adapters/inbound/http/types.js';
import { webPushDeviceKey } from '@notification/domain/device.js';
import { FakeDeviceRepository, FakePreferenceRepository } from '@notification/tests/unit/push-fakes.js';

const TOKEN = 'fGx3k:APA91bH-realistic_looking.token0123456789';
const verifyAccessToken: VerifyAccessToken = (token) =>
  Promise.resolve(
    token === 'valid-u1'
      ? ok({ userId: 'u1', email: 'u1@example.com' })
      : ok({ userId: 'u2', email: 'u2@example.com' }),
  );

const makeDeps = (): NotificationHttpDeps & {
  devices: FakeDeviceRepository;
  preferences: FakePreferenceRepository;
} => ({
  devices: new FakeDeviceRepository(),
  preferences: new FakePreferenceRepository(),
  clock: fixedClock(new Date('2026-11-21T10:00:00.000Z')),
  verifyAccessToken,
});

const call = (
  deps: NotificationHttpDeps,
  method: string,
  path: string,
  options: { body?: unknown; bearer?: string | null } = {},
) =>
  handleRequest(notificationApp, deps, {
    method,
    path: `/api/v1${path}`,
    headers: options.bearer === null ? {} : { authorization: `Bearer ${options.bearer ?? 'valid-u1'}` },
    query: {},
    body: options.body,
  });

describe('POST /devices (FR-8.5)', () => {
  it('registers the caller’s device and answers 201', async () => {
    const deps = makeDeps();

    const response = await call(deps, 'POST', '/devices', {
      body: { token: TOKEN, platform: 'android', appVersion: '1.2' },
    });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({ registered: true });
    expect(deps.devices.live('u1')).toEqual([TOKEN]);
  });

  it('answers 401 without a token', async () => {
    const response = await call(makeDeps(), 'POST', '/devices', {
      body: { token: TOKEN, platform: 'android' },
      bearer: null,
    });
    expect(response.status).toBe(401);
  });

  it.each([
    ['a body of the wrong shape', { nope: true }],
    ['a token that cannot be one', { token: 'x', platform: 'android' }],
    ['an unknown platform', { token: TOKEN, platform: 'ios' }],
  ])('answers 400 for %s', async (_name, body) => {
    const deps = makeDeps();
    const response = await call(deps, 'POST', '/devices', { body });
    expect(response.status).toBe(400);
    expect(deps.devices.rows).toHaveLength(0);
  });
});

describe('POST /devices for Web Push (FR-8.6, D-191)', () => {
  const endpoint = 'https://updates.push.services.mozilla.com/wpush/v2/abc';
  const subscription = {
    endpoint,
    // `expirationTime` is what a browser's toJSON() adds; it is ignored, not refused.
    expirationTime: null,
    keys: {
      p256dh: Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 7)]).toString('base64url'),
      auth: Buffer.alloc(16, 9).toString('base64url'),
    },
  };

  it('registers a subscription and answers 201; DELETE by its endpoint hash retires it', async () => {
    const deps = makeDeps();

    const created = await call(deps, 'POST', '/devices', {
      body: { provider: 'webpush', subscription, userAgent: 'Firefox' },
    });
    expect(created.status).toBe(201);
    expect(deps.devices.live('u1')).toEqual([webPushDeviceKey(endpoint)]);

    const deleted = await call(deps, 'DELETE', `/devices/${webPushDeviceKey(endpoint)}`);
    expect(deleted.status).toBe(204);
    expect(deps.devices.live('u1')).toEqual([]);
  });

  it.each([
    ['an endpoint that is not a push service (SSRF)', { endpoint: 'https://internal.example/hook' }],
    ['plain http', { endpoint: 'http://updates.push.services.mozilla.com/x' }],
    ['keys of the wrong size', { keys: { p256dh: 'AAAA', auth: 'AAAA' } }],
  ])('answers 400 for %s', async (_name, override) => {
    const deps = makeDeps();
    const response = await call(deps, 'POST', '/devices', {
      body: { provider: 'webpush', subscription: { ...subscription, ...override } },
    });
    expect(response.status).toBe(400);
    expect(deps.devices.rows).toHaveLength(0);
  });

  it('answers 400 when the subscription is missing', async () => {
    const response = await call(makeDeps(), 'POST', '/devices', { body: { provider: 'webpush' } });
    expect(response.status).toBe(400);
  });
});

describe('DELETE /devices/:token (FR-8.5)', () => {
  it('retires the caller’s device and answers 204', async () => {
    const deps = makeDeps();
    deps.devices.seed('u1', TOKEN);

    const response = await call(deps, 'DELETE', `/devices/${encodeURIComponent(TOKEN)}`);

    expect(response.status).toBe(204);
    expect(deps.devices.live('u1')).toEqual([]);
  });

  it('answers 204 for someone else’s token and does not retire it', async () => {
    const deps = makeDeps();
    deps.devices.seed('u1', TOKEN);

    const response = await call(deps, 'DELETE', `/devices/${encodeURIComponent(TOKEN)}`, {
      bearer: 'someone-else',
    });

    expect(response.status).toBe(204);
    expect(deps.devices.live('u1')).toEqual([TOKEN]);
  });

  it('answers 401 without a token', async () => {
    const response = await call(makeDeps(), 'DELETE', `/devices/${TOKEN}`, { bearer: null });
    expect(response.status).toBe(401);
  });

  it('answers 400 for a token that cannot be one', async () => {
    const response = await call(makeDeps(), 'DELETE', '/devices/x');
    expect(response.status).toBe(400);
  });
});

// D-193, FR-8.7 — what the person wants a phone notification for.
describe('GET/PUT /notification-preferences (FR-8.7)', () => {
  it('GET answers the defaults for a person who never chose', async () => {
    const response = await call(makeDeps(), 'GET', '/notification-preferences');

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      message: true,
      mention: true,
      social: true,
      reaction: false,
      hideContent: false,
    });
  });

  it('PUT saves the fields it names, keeps the rest and answers the full set', async () => {
    const deps = makeDeps();

    const first = await call(deps, 'PUT', '/notification-preferences', { body: { reaction: true } });
    const second = await call(deps, 'PUT', '/notification-preferences', { body: { hideContent: true } });

    expect(first.status).toBe(200);
    expect(second.body).toEqual({
      message: true,
      mention: true,
      social: true,
      reaction: true,
      hideContent: true,
    });
    expect((await call(deps, 'GET', '/notification-preferences')).body).toEqual(second.body);
  });

  it('keeps one person’s settings apart from another’s', async () => {
    const deps = makeDeps();
    await call(deps, 'PUT', '/notification-preferences', { body: { message: false } });

    const other = await call(deps, 'GET', '/notification-preferences', { bearer: 'valid-u2' });

    expect((other.body as { message: boolean }).message).toBe(true);
  });

  it.each([
    ['an empty body', {}],
    ['no body', undefined],
    ['an unknown key', { reactions: true }],
    ['a non-boolean value', { message: 'yes' }],
    ['an array', [true]],
  ])('PUT refuses %s with 400', async (_name, body) => {
    const deps = makeDeps();

    const response = await call(deps, 'PUT', '/notification-preferences', { body });

    expect(response.status).toBe(400);
    expect(deps.preferences.stored.size).toBe(0);
  });

  it('needs a signed-in caller', async () => {
    expect((await call(makeDeps(), 'GET', '/notification-preferences', { bearer: null })).status).toBe(401);
    expect(
      (await call(makeDeps(), 'PUT', '/notification-preferences', { body: { message: true }, bearer: null }))
        .status,
    ).toBe(401);
  });
});
