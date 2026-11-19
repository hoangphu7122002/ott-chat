import { appError, err, ErrorCode, ok } from '@ott/kernel';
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
import { clock, profile } from '@identity/tests/unit/support.js';

/**
 * The people routes through the real router (D-120): path params are UUIDs,
 * so the ids below are too.
 */
const AN = '00000000-0000-7000-8000-00000000000a';
const BINH = '00000000-0000-7000-8000-00000000000b';
const CHI = '00000000-0000-7000-8000-00000000000c';

const verify: VerifyAccessToken = async (token) =>
  token === 'an'
    ? ok({ userId: AN, email: 'an@example.com' })
    : token === 'binh'
      ? ok({ userId: BINH, email: 'binh@example.com' })
      : token === 'chi'
        ? ok({ userId: CHI, email: 'chi@example.com' })
        : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const makeDeps = (): IdentityDeps => ({
  profiles: new FakeProfileRepository([profile(AN, 'An'), profile(BINH, 'Bình'), profile(CHI, 'Chi')]),
  requests: new FakeFriendRequestRepository(),
  blocks: new FakeBlockRepository(),
  admins: new FakeAdminDirectory(),
  adminAccounts: new FakeAdminAccountRepository(),
  deletions: new FakeAccountDeletionRepository(),
  clock,
  verifyAccessToken: verify,
});

const call = (
  deps: IdentityDeps,
  as: string,
  method: string,
  path: string,
  extra: { body?: unknown; query?: Record<string, string> } = {},
): Promise<HttpResponse> =>
  handleRequest(identityApp, deps, {
    method,
    path: `/api/v1${path}`,
    headers: { authorization: `Bearer ${as}` },
    query: extra.query ?? {},
    body: extra.body,
  });

const idOf = (response: HttpResponse): string => {
  const body = response.body;
  if (typeof body !== 'object' || body === null || !('id' in body) || typeof body.id !== 'string') {
    throw new Error('no id in response');
  }
  return body.id;
};

describe('GET /users/:id', () => {
  it('returns UserProfileDto — never the email (FR-1.5)', async () => {
    const response = await call(makeDeps(), 'an', 'GET', `/users/${BINH}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: BINH,
      displayName: 'Bình',
      avatarUrl: null,
      coverUrl: null,
      friendship: 'none',
    });
    expect(JSON.stringify(response.body)).not.toContain('@');
  });

  it('404 for an unknown user; 400 for a non-UUID id; 401 without a token', async () => {
    const deps = makeDeps();
    expect((await call(deps, 'an', 'GET', '/users/00000000-0000-7000-8000-0000000000ff')).status).toBe(404);
    expect((await call(deps, 'an', 'GET', '/users/not-a-uuid')).status).toBe(400);
    expect((await call(deps, 'nobody', 'GET', `/users/${BINH}`)).status).toBe(401);
  });
});

describe('friend requests over HTTP', () => {
  it('send → incoming list → accept → both see friends and contacts', async () => {
    const deps = makeDeps();
    const sent = await call(deps, 'an', 'POST', '/friend-requests', { body: { userId: BINH } });
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({
      fromUserId: AN,
      toUserId: BINH,
      status: 'pending',
      other: { id: BINH, displayName: 'Bình', avatarUrl: null },
    });

    const incoming = await call(deps, 'binh', 'GET', '/friend-requests', {
      query: { direction: 'incoming' },
    });
    expect(incoming.status).toBe(200);
    expect(incoming.body).toEqual([
      expect.objectContaining({ id: idOf(sent), other: expect.objectContaining({ id: AN }) }),
    ]);

    const accepted = await call(deps, 'binh', 'POST', `/friend-requests/${idOf(sent)}/accept`);
    expect(accepted.status).toBe(200);
    expect(accepted.body).toMatchObject({ status: 'accepted' });

    expect((await call(deps, 'an', 'GET', `/users/${BINH}`)).body).toMatchObject({ friendship: 'friends' });
    expect((await call(deps, 'binh', 'GET', '/contacts')).body).toEqual([
      expect.objectContaining({ contactId: AN, displayName: 'An' }),
    ]);
  });

  it('decline and cancel route to the right party', async () => {
    const deps = makeDeps();
    const sent = await call(deps, 'an', 'POST', '/friend-requests', { body: { userId: BINH } });
    const id = idOf(sent);

    expect((await call(deps, 'an', 'POST', `/friend-requests/${id}/decline`)).status).toBe(403);
    expect((await call(deps, 'binh', 'POST', `/friend-requests/${id}/cancel`)).status).toBe(403);
    expect((await call(deps, 'an', 'POST', `/friend-requests/${id}/cancel`)).status).toBe(200);
  });

  it('direction is required and must be incoming|outgoing', async () => {
    const deps = makeDeps();
    expect((await call(deps, 'an', 'GET', '/friend-requests')).status).toBe(400);
    expect((await call(deps, 'an', 'GET', '/friend-requests', { query: { direction: 'both' } })).status).toBe(
      400,
    );
  });

  it('DELETE /friends/:userId unfriends, 204', async () => {
    const deps = makeDeps();
    const sent = await call(deps, 'an', 'POST', '/friend-requests', { body: { userId: BINH } });
    await call(deps, 'binh', 'POST', `/friend-requests/${idOf(sent)}/accept`);

    expect((await call(deps, 'an', 'DELETE', `/friends/${BINH}`)).status).toBe(204);
    expect((await call(deps, 'binh', 'GET', '/contacts')).body).toEqual([]);
  });
});

describe('blocks over HTTP', () => {
  it('PUT → GET lists it → the blocked user’s request is 403 BLOCKED → DELETE lifts it', async () => {
    const deps = makeDeps();
    expect((await call(deps, 'an', 'PUT', `/blocks/${BINH}`)).status).toBe(204);

    const listed = await call(deps, 'an', 'GET', '/blocks');
    expect(listed.body).toEqual([
      { userId: BINH, displayName: 'Bình', blockedAt: '2026-01-01T00:00:00.000Z' },
    ]);

    const refused = await call(deps, 'binh', 'POST', '/friend-requests', { body: { userId: AN } });
    expect(refused.status).toBe(403);
    expect(refused.body).toEqual({
      error: {
        code: 'FORBIDDEN',
        message: 'not available between these users',
        detail: { reason: 'BLOCKED' },
      },
    });
    // The legacy route is the same door.
    expect((await call(deps, 'binh', 'POST', '/contacts', { body: { contactId: AN } })).body).toEqual(
      refused.body,
    );
    // And the blocker gets the very same answer: nobody learns who blocked whom.
    expect((await call(deps, 'an', 'POST', '/friend-requests', { body: { userId: BINH } })).body).toEqual(
      refused.body,
    );

    expect((await call(deps, 'an', 'DELETE', `/blocks/${BINH}`)).status).toBe(204);
    expect((await call(deps, 'binh', 'POST', '/friend-requests', { body: { userId: AN } })).status).toBe(201);
  });
});

describe('GET /people/suggestions (D-160, FR-1.15)', () => {
  const befriend = async (deps: IdentityDeps, from: string, to: string, toToken: string) => {
    const sent = await call(deps, from, 'POST', '/friend-requests', {
      body: { userId: { an: AN, binh: BINH, chi: CHI }[to] },
    });
    await call(deps, toToken, 'POST', `/friend-requests/${idOf(sent)}/accept`);
  };

  it('lists a friend of a friend with the mutual count — never the email', async () => {
    const deps = makeDeps();
    await befriend(deps, 'an', 'binh', 'binh');
    await befriend(deps, 'binh', 'chi', 'chi');

    const response = await call(deps, 'an', 'GET', '/people/suggestions');

    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ id: CHI, displayName: 'Chi', avatarUrl: null, mutualCount: 1 }]);
    expect(JSON.stringify(response.body)).not.toContain('@');
  });

  it('is an empty list with no friends, and 401 without a token', async () => {
    const deps = makeDeps();
    expect((await call(deps, 'an', 'GET', '/people/suggestions')).body).toEqual([]);
    expect((await call(deps, 'nobody', 'GET', '/people/suggestions')).status).toBe(401);
  });

  it('caps limit at 50: 51, 0 and a word are 400; 50 is fine', async () => {
    const deps = makeDeps();
    const withLimit = (limit: string) => call(deps, 'an', 'GET', '/people/suggestions', { query: { limit } });
    expect((await withLimit('50')).status).toBe(200);
    expect((await withLimit('51')).status).toBe(400);
    expect((await withLimit('0')).status).toBe(400);
    expect((await withLimit('many')).status).toBe(400);
  });
});
