import {
  appError,
  createMemoryRateCounter,
  createRateLimiter,
  err,
  ErrorCode,
  fixedClock,
  ok,
} from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { handleRequest, type HttpResponse, type VerifyAccessToken } from '@ott/platform/http';
import { chatApp } from '@chat/adapters/inbound/http/routes.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import { memberOf, invitePorts, GROUP, OWNER, NOW } from '@chat/tests/unit/invite-fakes.js';

/** F2, FR-2.12, D-176 through the real router: statuses, the envelope, route precedence. */
const ALICE = '00000000-0000-7000-8000-0000000000b1';
const BOB = '00000000-0000-7000-8000-0000000000b2';

const verify: VerifyAccessToken = async (token) => {
  const ids: Record<string, string> = { owner: OWNER, alice: ALICE, bob: BOB };
  const userId = ids[token];
  return userId === undefined
    ? err(appError(ErrorCode.Unauthorised, 'unknown token'))
    : ok({ userId, email: `${token}@example.com` });
};

const makeDeps = (overrides: Partial<ChatDeps> = {}, memberIds: string[] = [OWNER]): ChatDeps => {
  const ports = invitePorts({ memberships: memberIds.map((id) => memberOf(id)) });
  return {
    conversations: ports.conversations,
    memberships: ports.memberships,
    messages: ports.messages,
    transaction: ports.transaction,
    events: ports.events,
    blocks: ports.blocks,
    isAdmin: () => Promise.resolve(ok(false)),
    clock: fixedClock(NOW),
    verifyAccessToken: verify,
    ...overrides,
  };
};

const call = (
  deps: ChatDeps,
  as: string,
  method: string,
  path: string,
  body?: unknown,
): Promise<HttpResponse> =>
  handleRequest(chatApp, deps, {
    method,
    path: `/api/v1${path}`,
    headers: { authorization: `Bearer ${as}` },
    query: {},
    body,
  });

const tokenOf = (response: HttpResponse): string => (response.body as { token: string }).token;

describe('the owner side', () => {
  it('POST /conversations/:id/invite is 201 with the token; GET shows terms but never the token', async () => {
    const deps = makeDeps();
    const created = await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`);
    expect(created.status).toBe(201);
    expect(tokenOf(created)).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(created.body).toMatchObject({ maxUses: null, useCount: 0, usable: true });

    const shown = await call(deps, 'owner', 'GET', `/conversations/${GROUP}/invite`);
    expect(shown.status).toBe(200);
    expect(shown.body).toMatchObject({ invite: { maxUses: null, useCount: 0, usable: true } });
    expect(JSON.stringify(shown.body)).not.toContain(tokenOf(created));
  });

  it('takes terms in the body, and refuses an invalid one with 400', async () => {
    const deps = makeDeps();
    const ok201 = await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`, {
      expiresInDays: 1,
      maxUses: 2,
    });
    expect(ok201.body).toMatchObject({ maxUses: 2 });
    const bad = await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`, { expiresInDays: 9999 });
    expect(bad.status).toBe(400);
    const shape = await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`, { maxUses: 'many' });
    expect(shape.status).toBe(400);
  });

  it('GET with no link is 200 { invite: null }; DELETE is 204 and idempotent', async () => {
    const deps = makeDeps();
    expect((await call(deps, 'owner', 'GET', `/conversations/${GROUP}/invite`)).body).toEqual({
      invite: null,
    });
    expect((await call(deps, 'owner', 'DELETE', `/conversations/${GROUP}/invite`)).status).toBe(204);
    expect((await call(deps, 'owner', 'DELETE', `/conversations/${GROUP}/invite`)).status).toBe(204);
  });

  it('a member is 403, a stranger 404, no token 401', async () => {
    const deps = makeDeps({}, [OWNER, ALICE]);
    expect((await call(deps, 'alice', 'POST', `/conversations/${GROUP}/invite`)).status).toBe(403);
    expect((await call(deps, 'bob', 'POST', `/conversations/${GROUP}/invite`)).status).toBe(404);
    expect((await call(deps, 'nobody', 'POST', `/conversations/${GROUP}/invite`)).status).toBe(401);
  });

  it('a non-UUID conversation id is 400, as every :id route', async () => {
    expect((await call(makeDeps(), 'owner', 'POST', '/conversations/not-a-uuid/invite')).status).toBe(400);
  });
});

describe('POST /conversations/join/:token', () => {
  it('joins, then is idempotent, and `join` is never read as a conversation id', async () => {
    const deps = makeDeps();
    const token = tokenOf(await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`));

    const first = await call(deps, 'alice', 'POST', `/conversations/join/${token}`);
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ conversationId: GROUP, joined: true });
    const second = await call(deps, 'alice', 'POST', `/conversations/join/${token}`);
    expect(second.body).toEqual({ conversationId: GROUP, joined: false });
  });

  it('every unusable link is the same 404 body; a removed member is 403 with a reason', async () => {
    const deps = makeDeps({}, [OWNER, ALICE]);
    const token = tokenOf(await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`));
    expect((await call(deps, 'owner', 'DELETE', `/conversations/${GROUP}/invite`)).status).toBe(204);

    const revoked = await call(deps, 'bob', 'POST', `/conversations/join/${token}`);
    const unknown = await call(deps, 'bob', 'POST', `/conversations/join/${'A'.repeat(32)}`);
    const malformed = await call(deps, 'bob', 'POST', '/conversations/join/x');
    expect([revoked.status, unknown.status, malformed.status]).toEqual([404, 404, 404]);
    expect(unknown.body).toEqual(revoked.body);
    expect(malformed.body).toEqual(revoked.body);

    // removed by the owner
    await call(deps, 'owner', 'DELETE', `/conversations/${GROUP}/members/${ALICE}`);
    const fresh = tokenOf(await call(deps, 'owner', 'POST', `/conversations/${GROUP}/invite`));
    const removed = await call(deps, 'alice', 'POST', `/conversations/join/${fresh}`);
    expect(removed.status).toBe(403);
    expect(removed.body).toMatchObject({ error: { detail: { reason: 'REMOVED_FROM_GROUP' } } });
  });

  it('needs sign-in, and answers 429 with Retry-After once the budget is spent', async () => {
    const limiter = createRateLimiter({
      counter: createMemoryRateCounter(),
      clock: fixedClock(NOW),
      rules: { 'chat.inviteJoin': { limit: 2, windowSec: 3600 } },
    });
    const deps = makeDeps({ limiter });
    expect((await call(deps, 'nobody', 'POST', `/conversations/join/${'A'.repeat(32)}`)).status).toBe(401);
    expect((await call(deps, 'bob', 'POST', '/conversations/join/x')).status).toBe(404);
    expect((await call(deps, 'bob', 'POST', '/conversations/join/x')).status).toBe(404);
    const limited = await call(deps, 'bob', 'POST', '/conversations/join/x');
    expect(limited.status).toBe(429);
    expect(limited.headers?.['retry-after']).toBeDefined();
  });
});
