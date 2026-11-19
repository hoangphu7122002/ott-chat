import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  getAdminUsers,
  postAdminLock,
  postAdminUnlock,
} from '@identity/adapters/inbound/http/handlers/admin-users.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { AdminAccount } from '@identity/domain/admin-account.js';
import {
  FakeAccountDeletionRepository,
  FakeAdminAccountRepository,
  FakeAdminDirectory,
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

const verify: VerifyAccessToken = async (token) =>
  token === 'boss-token'
    ? ok({ userId: 'boss', email: 'boss@example.com' })
    : token === 'an-token'
      ? ok({ userId: 'an', email: 'an@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const account = (userId: string, isAdmin = false): AdminAccount => ({
  userId,
  email: `${userId}@example.com`,
  displayName: userId,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  lockedUntil: userId === 'an' ? new Date('2126-01-01T00:00:00.000Z') : null,
  deleted: false,
  isAdmin,
  roles: isAdmin ? ["admin"] : [],
  deletion: null,
});

const setup = () => {
  const adminAccounts = new FakeAdminAccountRepository([account('boss', true), account('an')]);
  const deps: IdentityDeps = {
    profiles: new FakeProfileRepository(),
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    admins: new FakeAdminDirectory(['boss']),
    adminAccounts,
    deletions: new FakeAccountDeletionRepository(),
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken: verify,
  };
  return { deps, adminAccounts };
};

const req = (
  token: string | undefined,
  extra: Partial<Pick<HttpRequest, 'params' | 'query' | 'body'>> = {},
): HttpRequest => ({
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  params: {},
  query: {},
  body: undefined,
  ...extra,
});

describe('GET /admin/users (D-126)', () => {
  it('401 without a token, 403 for a non-admin', async () => {
    expect((await getAdminUsers(setup().deps, req(undefined))).status).toBe(401);
    expect((await getAdminUsers(setup().deps, req('an-token'))).status).toBe(403);
  });

  it('400 for a limit outside 1-100', async () => {
    for (const limit of ['0', '101', 'x']) {
      expect((await getAdminUsers(setup().deps, req('boss-token', { query: { limit } }))).status).toBe(400);
    }
  });

  it('200 with the page; defaults to limit 50 and no filter', async () => {
    const { deps, adminAccounts } = setup();
    const response = await getAdminUsers(deps, req('boss-token'));
    expect(response.status).toBe(200);
    expect(adminAccounts.lastList).toEqual({ q: null, limit: 50, cursor: null });
    expect(response.body).toEqual({
      items: [
        {
          userId: 'boss',
          email: 'boss@example.com',
          displayName: 'boss',
          createdAt: '2026-01-01T00:00:00.000Z',
          lockedUntil: null,
          deleted: false,
          isAdmin: true,
          roles: ['admin'],
          deletion: null,
        },
        {
          userId: 'an',
          email: 'an@example.com',
          displayName: 'an',
          createdAt: '2026-01-01T00:00:00.000Z',
          lockedUntil: '2126-01-01T00:00:00.000Z',
          deleted: false,
          isAdmin: false,
          roles: [],
          deletion: null,
        },
      ],
      nextCursor: null,
    });
  });

  it('trims q and passes limit and cursor through', async () => {
    const { deps, adminAccounts } = setup();
    await getAdminUsers(deps, req('boss-token', { query: { q: '  trần ', limit: '10', cursor: 'abc' } }));
    expect(adminAccounts.lastList).toEqual({ q: 'trần', limit: 10, cursor: 'abc' });
  });
});

describe('POST /admin/users/:userId/lock and /unlock (D-126)', () => {
  it('401 / 403 before anything is written', async () => {
    const { deps, adminAccounts } = setup();
    const params = { userId: 'an' };
    expect((await postAdminLock(deps, req(undefined, { params }))).status).toBe(401);
    expect((await postAdminLock(deps, req('an-token', { params }))).status).toBe(403);
    expect((await postAdminUnlock(deps, req(undefined, { params }))).status).toBe(401);
    expect((await postAdminUnlock(deps, req('an-token', { params }))).status).toBe(403);
    expect(adminAccounts.audit).toEqual([]);
  });

  it('400 for a reason over 500 characters or a body of the wrong shape', async () => {
    const { deps } = setup();
    const params = { userId: 'an' };
    expect(
      (await postAdminLock(deps, req('boss-token', { params, body: { reason: 'x'.repeat(501) } }))).status,
    ).toBe(400);
    expect((await postAdminLock(deps, req('boss-token', { params, body: { reason: 5 } }))).status).toBe(400);
  });

  it('204 for lock, with the trimmed reason; no body or a blank reason is no reason', async () => {
    const { deps, adminAccounts } = setup();
    const params = { userId: 'an' };
    expect(
      (await postAdminLock(deps, req('boss-token', { params, body: { reason: '  spam  ' } }))).status,
    ).toBe(204);
    expect((await postAdminLock(deps, req('boss-token', { params }))).status).toBe(204);
    expect((await postAdminLock(deps, req('boss-token', { params, body: { reason: '  ' } }))).status).toBe(
      204,
    );
    expect(adminAccounts.audit.map((a) => a.reason)).toEqual(['spam', null, null]);
  });

  it('204 for unlock', async () => {
    const { deps, adminAccounts } = setup();
    expect((await postAdminUnlock(deps, req('boss-token', { params: { userId: 'an' } }))).status).toBe(204);
    expect(adminAccounts.audit).toEqual([
      { action: 'unlock', actorId: 'boss', targetId: 'an', reason: null },
    ]);
  });

  it('409 for yourself, 404 for an unknown user', async () => {
    const { deps } = setup();
    expect((await postAdminLock(deps, req('boss-token', { params: { userId: 'boss' } }))).status).toBe(409);
    expect((await postAdminUnlock(deps, req('boss-token', { params: { userId: 'ghost' } }))).status).toBe(
      404,
    );
  });
});
