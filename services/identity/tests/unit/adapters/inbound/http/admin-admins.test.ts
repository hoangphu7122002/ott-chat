import { appError, ErrorCode, err, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  deleteAdminAdmin,
  getAdminAdmins,
  getRoleAudit,
  postAdminAdmin,
  putAdminRoles,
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

const verify: VerifyAccessToken = async (token) => {
  const who = token.replace('-token', '');
  return ['root', 'boss', 'an'].includes(who)
    ? ok({ userId: who, email: `${who}@example.com` })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));
};

/** root: superadmin; boss, other: admin; an: plain user. */
const setup = () => {
  const directory = new FakeAdminDirectory(
    ['boss', 'other'],
    undefined,
    ['root', 'boss', 'other', 'an'].map((id) => ({ id, email: `${id}@example.com` })),
    ['root'],
  );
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

const reasonOf = (body: unknown): unknown =>
  (body as { error?: { detail?: { reason?: unknown } } }).error?.detail?.reason;

describe('GET /admin/admins (D-154, D-161)', () => {
  it('401 without a token, 403 for a plain user', async () => {
    expect((await getAdminAdmins(setup().deps, req(undefined))).status).toBe(401);
    expect((await getAdminAdmins(setup().deps, req('an-token'))).status).toBe(403);
  });

  it('200 for an admin (roles.view), with each person and their role grants', async () => {
    const response = await getAdminAdmins(setup().deps, req('boss-token'));
    expect(response.status).toBe(200);
    const items = (response.body as { items: { userId: string; roles: { role: string }[] }[] }).items;
    expect(items.map((i) => [i.userId, i.roles.map((r) => r.role)])).toEqual([
      ['boss', ['admin']],
      ['other', ['admin']],
      ['root', ['superadmin']],
    ]);
    expect(items[0]).toMatchObject({
      email: 'boss@example.com',
      since: '2026-01-01T00:00:00.000Z',
      grantedByEmail: null,
    });
  });
});

describe('POST /admin/admins (D-154, D-161)', () => {
  it('401 / 403 before the body is read; an admin lacks roles.manage', async () => {
    const { deps, directory } = setup();
    const body = { email: 'an@example.com' };
    expect((await postAdminAdmin(deps, req(undefined, { body }))).status).toBe(401);
    expect((await postAdminAdmin(deps, req('an-token', { body }))).status).toBe(403);
    expect((await postAdminAdmin(deps, req('boss-token', { body }))).status).toBe(403);
    expect(directory.audit).toEqual([]);
  });

  it('400 for a bad body, a bad address or an unknown role', async () => {
    const { deps, directory } = setup();
    for (const body of [
      undefined,
      {},
      { email: 5 },
      { email: 'nope' },
      { email: 'an@example.com', role: 'god' },
    ]) {
      expect((await postAdminAdmin(deps, req('root-token', { body }))).status).toBe(400);
    }
    expect(directory.audit).toEqual([]);
  });

  it('200 and alreadyAdmin false for a new grant; true, without a second audit row, when repeated', async () => {
    const { deps, directory } = setup();
    const body = { email: 'AN@example.com' };
    const first = await postAdminAdmin(deps, req('root-token', { body }));
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({
      admin: { userId: 'an', email: 'an@example.com' },
      alreadyAdmin: false,
    });
    const again = await postAdminAdmin(deps, req('root-token', { body }));
    expect(again.body).toMatchObject({ alreadyAdmin: true });
    expect(directory.audit).toEqual([
      { action: 'grant_role', actorId: 'root', targetId: 'an', role: 'admin' },
    ]);
  });

  it('403 ROLE_NOT_MANAGEABLE for role superadmin; 409 SUPERADMIN_PROTECTED for a superadmin; 404 unknown', async () => {
    const { deps } = setup();
    const promote = await postAdminAdmin(
      deps,
      req('root-token', { body: { email: 'an@example.com', role: 'superadmin' } }),
    );
    expect([promote.status, reasonOf(promote.body)]).toEqual([403, 'ROLE_NOT_MANAGEABLE']);
    const onRoot = await postAdminAdmin(deps, req('root-token', { body: { email: 'root@example.com' } }));
    expect([onRoot.status, reasonOf(onRoot.body)]).toEqual([409, 'SUPERADMIN_PROTECTED']);
    const ghost = await postAdminAdmin(deps, req('root-token', { body: { email: 'ghost@example.com' } }));
    expect(ghost.status).toBe(404);
  });
});

describe('DELETE /admin/admins/:userId (D-154, D-161)', () => {
  it('401 / 403 before anything is written', async () => {
    const { deps, directory } = setup();
    const params = { userId: 'other' };
    expect((await deleteAdminAdmin(deps, req(undefined, { params }))).status).toBe(401);
    expect((await deleteAdminAdmin(deps, req('an-token', { params }))).status).toBe(403);
    expect((await deleteAdminAdmin(deps, req('boss-token', { params }))).status).toBe(403);
    expect(directory.audit).toEqual([]);
  });

  it('204 for an admin, revoked by a superadmin', async () => {
    const { deps, directory } = setup();
    expect((await deleteAdminAdmin(deps, req('root-token', { params: { userId: 'other' } }))).status).toBe(
      204,
    );
    expect(directory.audit).toEqual([
      { action: 'revoke_role', actorId: 'root', targetId: 'other', role: 'admin' },
    ]);
  });

  it('409 for a superadmin (themself included); 404 for someone without the role; 400 unknown role', async () => {
    const { deps } = setup();
    const self = await deleteAdminAdmin(deps, req('root-token', { params: { userId: 'root' } }));
    expect([self.status, reasonOf(self.body)]).toEqual([409, 'SUPERADMIN_PROTECTED']);
    expect((await deleteAdminAdmin(deps, req('root-token', { params: { userId: 'an' } }))).status).toBe(404);
    expect(
      (await deleteAdminAdmin(deps, req('root-token', { params: { userId: 'other' }, query: { role: 'x' } })))
        .status,
    ).toBe(400);
  });
});

describe('PUT /admin/admins/:userId/roles (D-161)', () => {
  it('403 for an admin; 200 for a superadmin, with the entry afterwards (null when none left)', async () => {
    const { deps, directory } = setup();
    const body = { roles: [] };
    expect((await putAdminRoles(deps, req('boss-token', { params: { userId: 'other' }, body }))).status).toBe(
      403,
    );
    const removed = await putAdminRoles(deps, req('root-token', { params: { userId: 'other' }, body }));
    expect([removed.status, removed.body]).toEqual([200, { admin: null }]);
    const added = await putAdminRoles(
      deps,
      req('root-token', { params: { userId: 'an' }, body: { roles: ['admin'] } }),
    );
    expect(added.status).toBe(200);
    expect(added.body).toMatchObject({ admin: { userId: 'an', roles: [{ role: 'admin' }] } });
    expect(directory.audit.map((a) => a.action)).toEqual(['revoke_role', 'grant_role']);
  });

  it('400 for a bad body; 403 for superadmin in the list; 409 for a superadmin target', async () => {
    const { deps } = setup();
    const params = { userId: 'an' };
    expect((await putAdminRoles(deps, req('root-token', { params, body: { roles: 'admin' } }))).status).toBe(
      400,
    );
    expect(
      (await putAdminRoles(deps, req('root-token', { params, body: { roles: ['superadmin'] } }))).status,
    ).toBe(403);
    const onRoot = await putAdminRoles(
      deps,
      req('root-token', { params: { userId: 'root' }, body: { roles: [] } }),
    );
    expect([onRoot.status, reasonOf(onRoot.body)]).toEqual([409, 'SUPERADMIN_PROTECTED']);
    const giveRoot = await putAdminRoles(
      deps,
      req('root-token', { params: { userId: 'root' }, body: { roles: ['admin'] } }),
    );
    expect([giveRoot.status, reasonOf(giveRoot.body)]).toEqual([409, 'SUPERADMIN_PROTECTED']);
  });
});

describe('GET /admin/role-audit (D-161)', () => {
  it('403 for an admin; 200 for a superadmin, newest first', async () => {
    const { deps } = setup();
    expect((await getRoleAudit(deps, req('boss-token'))).status).toBe(403);
    await deleteAdminAdmin(deps, req('root-token', { params: { userId: 'other' } }));
    const response = await getRoleAudit(deps, req('root-token', { query: { limit: '10' } }));
    expect(response.status).toBe(200);
    expect(response.body).toMatchObject({
      items: [{ action: 'revoke_role', targetId: 'other' }],
      nextCursor: null,
    });
    expect((await getRoleAudit(deps, req('root-token', { query: { limit: '0' } }))).status).toBe(400);
  });
});
