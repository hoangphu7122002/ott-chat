import {
  appError,
  createMemoryRateCounter,
  createRateLimiter,
  err,
  ErrorCode,
  ok,
  type RateLimiter,
} from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { handleRequest, type HttpResponse, type VerifyAccessToken } from '@ott/platform/http';
import { identityApp } from '@identity/adapters/inbound/http/routes.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import {
  FakeAccountDeletionRepository,
  FakeAdminAccountRepository,
  FakeAdminDirectory,
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';
import { FakeFriendQrRepository } from '@identity/tests/unit/qr-fakes.js';
import { clock, profile } from '@identity/tests/unit/support.js';

/** FR-1.17, D-175 — the friend QR through the real router. */
const AN = '00000000-0000-7000-8000-00000000000a';
const BINH = '00000000-0000-7000-8000-00000000000b';
const GONE = '00000000-0000-7000-8000-00000000000d';

const verify: VerifyAccessToken = async (token) =>
  token === 'an'
    ? ok({ userId: AN, email: 'an@example.com' })
    : token === 'binh'
      ? ok({ userId: BINH, email: 'binh@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const makeDeps = (
  extra: Omit<Partial<IdentityDeps>, 'qr'> = {},
): IdentityDeps & { qr: FakeFriendQrRepository } => ({
  profiles: new FakeProfileRepository([
    profile(AN, 'An'),
    profile(BINH, 'Bình'),
    profile(GONE, 'Gone', new Date('2025-12-31T00:00:00.000Z')),
  ]),
  requests: new FakeFriendRequestRepository(),
  blocks: new FakeBlockRepository(),
  qr: new FakeFriendQrRepository(),
  admins: new FakeAdminDirectory(),
  adminAccounts: new FakeAdminAccountRepository(),
  deletions: new FakeAccountDeletionRepository(),
  clock,
  verifyAccessToken: verify,
  ...extra,
});

const call = (deps: IdentityDeps, as: string, method: string, path: string): Promise<HttpResponse> =>
  handleRequest(identityApp, deps, {
    method,
    path: `/api/v1${path}`,
    headers: { authorization: `Bearer ${as}` },
    query: {},
    body: undefined,
  });

const tokenOf = (response: HttpResponse): string => {
  const body = response.body as { token?: unknown };
  if (typeof body?.token !== 'string') throw new Error('no token in response');
  return body.token;
};

describe('GET /me/qr', () => {
  it('creates a 192-bit token once and returns the same one afterwards', async () => {
    const deps = makeDeps();
    const first = await call(deps, 'an', 'GET', '/me/qr');
    const second = await call(deps, 'an', 'GET', '/me/qr');
    expect(first.status).toBe(200);
    expect(tokenOf(first)).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(tokenOf(second)).toBe(tokenOf(first));
  });

  it('gives each person their own token', async () => {
    const deps = makeDeps();
    const an = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    const binh = tokenOf(await call(deps, 'binh', 'GET', '/me/qr'));
    expect(an).not.toBe(binh);
  });

  it('needs a signed-in caller', async () => {
    expect((await call(makeDeps(), 'nobody', 'GET', '/me/qr')).status).toBe(401);
  });

  it('answers 404 where the QR store is not wired', async () => {
    const { qr, ...bare } = makeDeps();
    expect(qr).toBeDefined();
    expect((await call(bare, 'an', 'GET', '/me/qr')).status).toBe(404);
  });
});

describe('POST /me/qr/rotate', () => {
  it('issues a new token and the old one stops resolving at once', async () => {
    const deps = makeDeps();
    const old = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    const rotated = await call(deps, 'an', 'POST', '/me/qr/rotate');
    expect(rotated.status).toBe(200);
    const fresh = tokenOf(rotated);
    expect(fresh).not.toBe(old);

    expect((await call(deps, 'binh', 'GET', `/users/by-qr/${old}`)).status).toBe(404);
    const viaNew = await call(deps, 'binh', 'GET', `/users/by-qr/${fresh}`);
    expect(viaNew.status).toBe(200);
    expect((viaNew.body as { id: string }).id).toBe(AN);
    // and the owner's GET now shows the new one
    expect(tokenOf(await call(deps, 'an', 'GET', '/me/qr'))).toBe(fresh);
  });

  it('is rate limited per user: 429 with Retry-After once the budget is spent', async () => {
    const limiter: RateLimiter = createRateLimiter({
      rules: { 'identity.qrRotate': { limit: 2, windowSec: 3600 } },
      counter: createMemoryRateCounter(),
      clock,
    });
    const deps = makeDeps({ limiter });
    expect((await call(deps, 'an', 'POST', '/me/qr/rotate')).status).toBe(200);
    expect((await call(deps, 'an', 'POST', '/me/qr/rotate')).status).toBe(200);
    const third = await call(deps, 'an', 'POST', '/me/qr/rotate');
    expect(third.status).toBe(429);
    expect(third.headers?.['retry-after']).toBeDefined();
    // another person is unaffected
    expect((await call(deps, 'binh', 'POST', '/me/qr/rotate')).status).toBe(200);
  });
});

describe('GET /users/by-qr/:token', () => {
  it('opens the owner profile as GET /users/:id would — no email', async () => {
    const deps = makeDeps();
    const token = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    const response = await call(deps, 'binh', 'GET', `/users/by-qr/${token}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: AN,
      displayName: 'An',
      avatarUrl: null,
      coverUrl: null,
      friendship: 'none',
    });
    expect(JSON.stringify(response.body)).not.toContain('@');
  });

  it('shows who I am to myself with friendship none (scanning my own QR)', async () => {
    const deps = makeDeps();
    const token = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    const response = await call(deps, 'an', 'GET', `/users/by-qr/${token}`);
    expect(response.status).toBe(200);
    expect((response.body as { friendship: string }).friendship).toBe('none');
  });

  it('answers every miss with the same 404: malformed, unknown, rotated, deleted owner', async () => {
    const deps = makeDeps();
    deps.qr.byUser.set(GONE, 'G'.repeat(32)); // a live token whose owner deleted their account
    const rotatedAway = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    await call(deps, 'an', 'POST', '/me/qr/rotate');

    const misses = await Promise.all(
      ['x', 'a'.repeat(200), 'U'.repeat(32), rotatedAway, 'G'.repeat(32), '%20%20%20'].map((token) =>
        call(deps, 'binh', 'GET', `/users/by-qr/${token}`),
      ),
    );
    for (const miss of misses) expect(miss.status).toBe(404);
    expect(new Set(misses.map((miss) => JSON.stringify(miss.body))).size).toBe(1);
  });

  it('a blocked pair still sees the profile; the friend request is what answers BLOCKED (D-120)', async () => {
    const deps = makeDeps();
    const token = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    expect((await call(deps, 'binh', 'PUT', `/blocks/${AN}`)).status).toBe(204);
    const response = await call(deps, 'binh', 'GET', `/users/by-qr/${token}`);
    expect(response.status).toBe(200);
    expect((response.body as { friendship: string }).friendship).toBe('blocked_by_me');
  });

  it('counts every attempt, hit or miss, against qrResolve', async () => {
    const limiter = createRateLimiter({
      rules: { 'identity.qrResolve': { limit: 3, windowSec: 60 } },
      counter: createMemoryRateCounter(),
      clock,
    });
    const deps = makeDeps({ limiter });
    const statuses: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      statuses.push((await call(deps, 'binh', 'GET', `/users/by-qr/${'Z'.repeat(31)}${i}`)).status);
    }
    expect(statuses).toEqual([404, 404, 404, 429, 429]);
  });

  it('needs a signed-in caller', async () => {
    expect((await call(makeDeps(), 'nobody', 'GET', `/users/by-qr/${'a'.repeat(32)}`)).status).toBe(401);
  });
});

describe('the friend request after a scan is the ordinary one (FR-1.6, D-120)', () => {
  it('scan, then POST /friend-requests; the second scan-and-add is idempotent', async () => {
    const deps = makeDeps();
    const token = tokenOf(await call(deps, 'an', 'GET', '/me/qr'));
    const scanned = await call(deps, 'binh', 'GET', `/users/by-qr/${token}`);
    const target = (scanned.body as { id: string }).id;

    const send = () =>
      handleRequest(identityApp, deps, {
        method: 'POST',
        path: '/api/v1/friend-requests',
        headers: { authorization: 'Bearer binh' },
        query: {},
        body: { userId: target },
      });
    const first = await send();
    const second = await send();
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect((second.body as { id: string }).id).toBe((first.body as { id: string }).id);
  });

  it('is refused 403 BLOCKED when the owner blocked the scanner', async () => {
    const deps = makeDeps();
    expect((await call(deps, 'an', 'PUT', `/blocks/${BINH}`)).status).toBe(204);
    const response = await handleRequest(identityApp, deps, {
      method: 'POST',
      path: '/api/v1/friend-requests',
      headers: { authorization: 'Bearer binh' },
      query: {},
      body: { userId: AN },
    });
    expect(response.status).toBe(403);
    expect(JSON.stringify(response.body)).toContain('BLOCKED');
  });
});
