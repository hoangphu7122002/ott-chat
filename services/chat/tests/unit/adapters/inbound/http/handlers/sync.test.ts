import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getSync } from '@chat/adapters/inbound/http/handlers/sync.js';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import type { SyncReader } from '@chat/application/ports.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: 'user-1', email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const calls: Array<{ userId: string; since: number; limit: number }> = [];
const sync: SyncReader = {
  messagesSince: async (userId, since, limit) => {
    calls.push({ userId, since, limit });
    return ok([]);
  },
};

const deps: ChatDeps = withTransaction({
  conversations: new FakeConversationRepository(),
  memberships: new FakeMembershipRepository(),
  messages: new FakeMessageRepository(),
  sync,
  clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
  verifyAccessToken,
});

const requestWith = (overrides: Partial<HttpRequest> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params: {},
  query: {},
  body: undefined,
  ...overrides,
});

describe('GET /sync (FR-9.3)', () => {
  it('answers 200 with an empty delta, scoped to the caller', async () => {
    const response = await getSync(deps, requestWith({ query: { since: '7' } }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ items: [], nextSince: 7, hasMore: false });
    expect(calls.at(-1)?.userId).toBe('user-1');
  });

  it('answers 400 without since', async () => {
    const response = await getSync(deps, requestWith());
    expect(response.status).toBe(400);
  });

  it('answers 400 for a since past the safe-integer range, not a store 500 (W-14)', async () => {
    const response = await getSync(deps, requestWith({ query: { since: '1e40' } }));
    expect(response.status).toBe(400);
  });

  it('answers 401 with no token', async () => {
    const response = await getSync(deps, requestWith({ headers: {}, query: { since: '0' } }));
    expect(response.status).toBe(401);
  });
});
