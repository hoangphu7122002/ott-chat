import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  postAdminDeletion,
  postMeDeletion,
} from '@identity/adapters/inbound/http/handlers/account-deletion.js';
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
import { profile } from '@identity/tests/unit/support.js';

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
  lockedUntil: null,
  deleted: false,
  isAdmin,
  roles: isAdmin ? ['admin'] : [],
  deletion: null,
});

const setup = () => {
  const deletions = new FakeAccountDeletionRepository();
  const deps: IdentityDeps = {
    profiles: new FakeProfileRepository([profile('an', 'An'), profile('boss', 'Boss')]),
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    admins: new FakeAdminDirectory(['boss']),
    adminAccounts: new FakeAdminAccountRepository([account('boss', true), account('an')]),
    deletions,
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken: verify,
  };
  return { deps, deletions };
};

const req = (
  token: string | undefined,
  extra: Partial<Pick<HttpRequest, 'params' | 'body'>> = {},
): HttpRequest => ({
  headers: token === undefined ? {} : { authorization: `Bearer ${token}` },
  params: {},
  query: {},
  body: undefined,
  ...extra,
});

describe('POST /me/deletion (FR-1.10)', () => {
  it('401 without a token, and nothing is written', async () => {
    const { deps, deletions } = setup();

    expect(
      (await postMeDeletion(deps, req(undefined, { body: { confirmEmail: 'an@example.com' } }))).status,
    ).toBe(401);
    expect(deletions.sagas.size).toBe(0);
  });

  it('400 for a body of the wrong shape or a reason over 500 characters', async () => {
    const { deps } = setup();

    expect((await postMeDeletion(deps, req('an-token'))).status).toBe(400);
    expect((await postMeDeletion(deps, req('an-token', { body: { confirmEmail: 5 } }))).status).toBe(400);
    expect(
      (
        await postMeDeletion(
          deps,
          req('an-token', { body: { confirmEmail: 'an@example.com', reason: 'x'.repeat(501) } }),
        )
      ).status,
    ).toBe(400);
  });

  it('400 when the typed email is not the account email', async () => {
    const { deps, deletions } = setup();

    const response = await postMeDeletion(
      deps,
      req('an-token', { body: { confirmEmail: 'wrong@example.com' } }),
    );

    expect(response.status).toBe(400);
    expect(deletions.sagas.size).toBe(0);
  });

  it('409 for an admin', async () => {
    const { deps } = setup();

    expect(
      (await postMeDeletion(deps, req('boss-token', { body: { confirmEmail: 'boss@example.com' } }))).status,
    ).toBe(409);
  });

  it('202 with the saga: pending, every step pending, requested by self', async () => {
    const { deps } = setup();

    const response = await postMeDeletion(
      deps,
      req('an-token', { body: { confirmEmail: 'An@Example.com', reason: '  moving on ' } }),
    );

    expect(response.status).toBe(202);
    expect(response.body).toEqual({
      status: 'pending',
      steps: { chat: 'pending', analytics: 'pending', notification: 'pending', media: 'pending' },
      blockedReason: null,
      requestedAt: '2026-01-01T00:00:00.000Z',
      completedAt: null,
      requestedBy: 'self',
    });
  });
});

describe('POST /admin/users/:userId/deletion (FR-1.11)', () => {
  it('401 / 403 before anything is written', async () => {
    const { deps, deletions } = setup();
    const params = { userId: 'an' };

    expect((await postAdminDeletion(deps, req(undefined, { params }))).status).toBe(401);
    expect((await postAdminDeletion(deps, req('an-token', { params }))).status).toBe(403);
    expect(deletions.sagas.size).toBe(0);
  });

  it('202 as the admin, audited; the DTO says an admin asked', async () => {
    const { deps, deletions } = setup();

    const response = await postAdminDeletion(
      deps,
      req('boss-token', { params: { userId: 'an' }, body: { reason: ' spam ' } }),
    );

    expect(response.status).toBe(202);
    expect(response.body).toMatchObject({ status: 'pending', requestedBy: 'admin' });
    expect(deletions.audits).toEqual([{ actorId: 'boss', targetId: 'an', reason: 'spam' }]);
  });

  it('409 for yourself, 404 for an unknown account', async () => {
    const { deps } = setup();

    expect((await postAdminDeletion(deps, req('boss-token', { params: { userId: 'boss' } }))).status).toBe(
      409,
    );
    expect((await postAdminDeletion(deps, req('boss-token', { params: { userId: 'nobody' } }))).status).toBe(
      404,
    );
  });
});
