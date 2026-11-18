import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getAdminMe } from '@identity/adapters/inbound/http/handlers/admin.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import {
  FakeAccountDeletionRepository,
  FakeAdminAccountRepository,
  FakeAdminDirectory,
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';
import { profile } from '@identity/tests/unit/support.js';

const verify: VerifyAccessToken = async (token) =>
  token === 'an-token'
    ? ok({ userId: 'an', email: 'an@example.com' })
    : token === 'binh-token'
      ? ok({ userId: 'binh', email: 'binh@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const deps = (): IdentityDeps => ({
  profiles: new FakeProfileRepository([profile('an', 'An'), profile('binh', 'Bình')]),
  requests: new FakeFriendRequestRepository(),
  blocks: new FakeBlockRepository(),
  admins: new FakeAdminDirectory(['an']),
  adminAccounts: new FakeAdminAccountRepository(),
  deletions: new FakeAccountDeletionRepository(),
  clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
  verifyAccessToken: verify,
});

const asToken = (token?: string): HttpRequest => ({
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  params: {},
  query: {},
  body: undefined,
});

describe('GET /admin/me (D-125)', () => {
  it('401 without a token', async () => {
    expect((await getAdminMe(deps(), asToken())).status).toBe(401);
  });

  it('403 for a signed-in user who is not an admin', async () => {
    expect((await getAdminMe(deps(), asToken('binh-token'))).status).toBe(403);
  });

  it("200 with the admin's id, email and display name", async () => {
    const response = await getAdminMe(deps(), asToken('an-token'));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ userId: 'an', email: 'an@example.com', displayName: 'An' });
  });
});
