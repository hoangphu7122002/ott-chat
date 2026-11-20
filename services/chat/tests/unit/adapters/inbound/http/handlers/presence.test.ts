import { FakeBlockChecker, FakePresencePrivacy } from '@chat/tests/unit/people-fakes.js';
import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getPresence } from '@chat/adapters/inbound/http/handlers/presence.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConnectionRepository,
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:02:00.000Z'));

const verifyAccessToken: VerifyAccessToken = async (token) => {
  if (token === 'alice-token') return ok({ userId: 'user-1', email: 'alice@example.com' });
  return err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

function makeDeps(overrides: Partial<ChatDeps> = {}): ChatDeps {
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    blocks: new FakeBlockChecker(),
    presencePrivacy: new FakePresencePrivacy(),
    clock,
    verifyAccessToken,
    ...overrides,
  });
}

function requestWith(overrides: Partial<HttpRequest> = {}): HttpRequest {
  return {
    headers: { authorization: 'Bearer alice-token' },
    params: {},
    query: {},
    body: undefined,
    ...overrides,
  };
}

describe('getPresence', () => {
  it("answers a caller's own signed-in status: online for a heartbeat 30s ago", async () => {
    const connections = new FakeConnectionRepository();
    await connections.register('user-2', 'conn-1', new Date('2026-01-01T00:01:30.000Z'));
    const deps = makeDeps({ connections });

    const response = await getPresence(deps, requestWith({ params: { userId: 'user-2' } }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: 'user-2', online: true });
  });

  it('answers offline for a user who has no open connection', async () => {
    const deps = makeDeps({ connections: new FakeConnectionRepository() });

    const response = await getPresence(deps, requestWith({ params: { userId: 'user-2' } }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: 'user-2', online: false });
  });

  it('answers 401 for a caller with no valid token — presence is not public', async () => {
    const deps = makeDeps({ connections: new FakeConnectionRepository() });

    const response = await getPresence(deps, requestWith({ headers: {}, params: { userId: 'user-2' } }));

    expect(response.status).toBe(401);
  });

  it('answers 400 when userId is missing from the path', async () => {
    const deps = makeDeps({ connections: new FakeConnectionRepository() });

    const response = await getPresence(deps, requestWith({ params: {} }));

    expect(response.status).toBe(400);
  });

  it('answers 500, naming the route, when the environment has no connections adapter wired', async () => {
    const deps = makeDeps(); // no `connections` override — same as an unconfigured environment

    const response = await getPresence(deps, requestWith({ params: { userId: 'user-2' } }));

    expect(response.status).toBe(500);
  });

  // BUG-012, D-120: the route hands the caller to the use case, so a block reads as offline.
  it('answers offline, not 403, across a block — the answer does not say who blocked', async () => {
    const connections = new FakeConnectionRepository();
    await connections.register('user-2', 'conn-1', new Date('2026-01-01T00:01:30.000Z'));
    const deps = makeDeps({ connections, blocks: new FakeBlockChecker().block('user-2', 'user-1') });

    const response = await getPresence(deps, requestWith({ params: { userId: 'user-2' } }));

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: 'user-2', online: false });
  });

  it('answers 500 rather than leaking presence when no block check is wired', async () => {
    const connections = new FakeConnectionRepository();
    await connections.register('user-2', 'conn-1', new Date('2026-01-01T00:01:30.000Z'));
    const rest = { ...makeDeps({ connections }) };
    delete (rest as { blocks?: unknown }).blocks;

    const response = await getPresence(rest, requestWith({ params: { userId: 'user-2' } }));

    expect(response.status).toBe(500);
  });
});
