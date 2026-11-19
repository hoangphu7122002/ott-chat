import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  deleteAdminAdmin,
  getAdminAdmins,
  postAdminAdmin,
} from '@identity/adapters/inbound/http/handlers/admin-admins.js';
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

const verify: VerifyAccessToken = async (token) =>
  token === 'boss-token'
    ? ok({ userId: 'boss', email: 'boss@example.com' })
    : token === 'an-token'
      ? ok({ userId: 'an', email: 'an@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const setup = (admins: readonly string[] = ['boss', 'other']) => {
  const directory = new FakeAdminDirectory(admins, undefined, [
    { id: 'boss', email: 'boss@example.com' },
    { id: 'other', email: 'other@example.com' },
    { id: 'an', email: 'an@example.com' },
  ]);
  const deps: IdentityDeps = {
    profiles: new FakeProfileRepository(),
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    admins: directory,
    adminAccounts: new FakeAdminAccountRepository(),
    deletions: new FakeAccountDeletionRepository(),
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken: verify,
  };
  return { deps, directory };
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

describe('GET /admin/admins (D-154)', () => {
  it('401 without a token, 403 for a non-admin', async () => {
    expect((await getAdminAdmins(setup().deps, req(undefined))).status).toBe(401);
    expect((await getAdminAdmins(setup().deps, req('an-token'))).status).toBe(403);
  });

  it('200 with the live admins', async () => {
    const response = await getAdminAdmins(setup().deps, req('boss-token'));
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      items: [
        {
          userId: 'boss',
          email: 'boss@example.com',
          displayName: 'boss',
          since: '2026-01-01T00:00:00.000Z',
          grantedByEmail: null,
        },
        {
          userId: 'other',
          email: 'other@example.com',
          displayName: 'other',
          since: '2026-01-01T00:00:00.000Z',
          grantedByEmail: null,
        },
      ],
    });
  });
});

describe('POST /admin/admins (D-154)', () => {
  it('401 / 403 before the body is read or anything is written', async () => {
    const { deps, directory } = setup();
    const body = { email: 'an@example.com' };
    expect((await postAdminAdmin(deps, req(undefined, { body }))).status).toBe(401);
    expect((await postAdminAdmin(deps, req('an-token', { body }))).status).toBe(403);
    expect(directory.audit).toEqual([]);
  });

  it('400 for a missing or non-string email, and for something that is not an address', async () => {
    const { deps, directory } = setup();
    for (const body of [undefined, {}, { email: 5 }, { email: 'nope' }]) {
      expect((await postAdminAdmin(deps, req('boss-token', { body }))).status).toBe(400);
    }
    expect(directory.audit).toEqual([]);
  });

  it('200 and alreadyAdmin false for a new grant; true, without a second audit row, when repeated', async () => {
    const { deps, directory } = setup();
    const body = { email: 'AN@example.com' };
    const first = await postAdminAdmin(deps, req('boss-token', { body }));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      admin: { userId: 'an', email: 'an@example.com' },
      alreadyAdmin: false,
    });
    const again = await postAdminAdmin(deps, req('boss-token', { body }));
    expect(again.status).toBe(200);
    expect(again.body).toMatchObject({ alreadyAdmin: true });
    expect(directory.audit).toEqual([{ action: 'grant', actorId: 'boss', targetId: 'an' }]);
  });

  it('404 when no account has that email', async () => {
    const { deps } = setup();
    expect(
      (await postAdminAdmin(deps, req('boss-token', { body: { email: 'ghost@example.com' } }))).status,
    ).toBe(404);
  });
});

describe('DELETE /admin/admins/:userId (D-154)', () => {
  it('401 / 403 before anything is written', async () => {
    const { deps, directory } = setup();
    const params = { userId: 'other' };
    expect((await deleteAdminAdmin(deps, req(undefined, { params }))).status).toBe(401);
    expect((await deleteAdminAdmin(deps, req('an-token', { params }))).status).toBe(403);
    expect(directory.audit).toEqual([]);
  });

  it('204 for another admin', async () => {
    const { deps, directory } = setup();
    expect((await deleteAdminAdmin(deps, req('boss-token', { params: { userId: 'other' } }))).status).toBe(
      204,
    );
    expect(directory.audit).toEqual([{ action: 'revoke', actorId: 'boss', targetId: 'other' }]);
  });

  it('409 for yourself, also when you are the only admin; 404 for someone who is no admin', async () => {
    const { deps } = setup();
    expect((await deleteAdminAdmin(deps, req('boss-token', { params: { userId: 'boss' } }))).status).toBe(
      409,
    );
    expect((await deleteAdminAdmin(deps, req('boss-token', { params: { userId: 'an' } }))).status).toBe(404);
    const alone = setup(['boss']);
    expect(
      (await deleteAdminAdmin(alone.deps, req('boss-token', { params: { userId: 'boss' } }))).status,
    ).toBe(409);
  });
});
