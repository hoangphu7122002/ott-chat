import { fixedClock, ok, err, appError, ErrorCode } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import {
  deleteContact,
  getContacts,
  getMe,
  getUsers,
  patchMe,
  postContacts,
} from '@identity/adapters/inbound/http/handlers.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import { createDisplayName } from '@identity/domain/display-name.js';
import { createEmail } from '@identity/domain/email.js';
import type { Profile } from '@identity/domain/profile.js';
import {
  FakeAccountDeletionRepository,
  FakeAdminAccountRepository,
  FakeAdminDirectory,
  FakeBlockRepository,
  FakeFriendRequestRepository,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

const email = createEmail('alice@example.com');
const displayName = createDisplayName('Alice');
if (!email.ok || !displayName.ok) throw new Error('setup failed');

const alice: Profile = {
  id: '00000000-0000-7000-8000-000000000001',
  email: email.value,
  displayName: displayName.value,
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
  deletedAt: null,
};

const otherEmail = createEmail('bob@example.com');
const otherName = createDisplayName('Bob');
if (!otherEmail.ok || !otherName.ok) throw new Error('setup failed');

const bob: Profile = {
  id: '00000000-0000-7000-8000-000000000002',
  email: otherEmail.value,
  displayName: otherName.value,
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
  deletedAt: null,
};

/** Always succeeds as `00000000-0000-7000-8000-000000000001` — most tests authenticate as Alice. */
const verifyAsAlice: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: '00000000-0000-7000-8000-000000000001', email: 'alice@example.com' })
    : token === 'bob-token'
      ? ok({ userId: '00000000-0000-7000-8000-000000000002', email: 'bob@example.com' })
      : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const asBob = { authorization: 'Bearer bob-token' };

function makeDeps(overrides: Partial<IdentityDeps> = {}): IdentityDeps {
  return {
    profiles: new FakeProfileRepository([alice, bob]),
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    admins: new FakeAdminDirectory(),
    adminAccounts: new FakeAdminAccountRepository(),
    deletions: new FakeAccountDeletionRepository(),
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken: verifyAsAlice,
    ...overrides,
  };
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

describe('getMe', () => {
  it('returns the caller profile when authenticated', async () => {
    const response = await getMe(makeDeps(), requestWith());
    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      id: '00000000-0000-7000-8000-000000000001',
      email: 'alice@example.com',
      displayName: 'Alice',
      avatarUrl: null,
      coverUrl: null,
      showReadReceipts: true,
      showLastSeen: true,
    });
  });

  it('returns 401 with no token', async () => {
    const response = await getMe(makeDeps(), requestWith({ headers: {} }));
    expect(response.status).toBe(401);
  });

  it('returns 401 with an invalid token', async () => {
    const response = await getMe(makeDeps(), requestWith({ headers: { authorization: 'Bearer garbage' } }));
    expect(response.status).toBe(401);
  });
});

describe('patchMe', () => {
  it('updates the caller own display name and returns 204', async () => {
    const deps = makeDeps();
    const response = await patchMe(deps, requestWith({ body: { displayName: 'Alicia' } }));
    expect(response.status).toBe(204);

    const after = await deps.profiles.findById('00000000-0000-7000-8000-000000000001');
    expect(after.ok && after.value.displayName.value).toBe('Alicia');
  });

  it('never lets the caller touch another profile: the target is always the caller, so 403 cannot arise here', async () => {
    const deps = makeDeps();
    await patchMe(deps, requestWith({ body: { displayName: 'Mallory' } }));

    // Bob (user-2) is untouched no matter what Alice's token authorises her to rename.
    const bobAfter = await deps.profiles.findById('00000000-0000-7000-8000-000000000002');
    expect(bobAfter.ok && bobAfter.value.displayName.value).toBe('Bob');
  });

  it('returns 400 for a malformed body', async () => {
    const response = await patchMe(makeDeps(), requestWith({ body: { displayName: 42 } }));
    expect(response.status).toBe(400);
  });

  it('returns 400 for a display name the domain rejects', async () => {
    const response = await patchMe(makeDeps(), requestWith({ body: { displayName: '   ' } }));
    expect(response.status).toBe(400);
  });

  it('returns 401 with no token', async () => {
    const response = await patchMe(makeDeps(), requestWith({ headers: {}, body: { displayName: 'X' } }));
    expect(response.status).toBe(401);
  });
});

describe('getUsers', () => {
  it('returns matches without another users email', async () => {
    const response = await getUsers(makeDeps(), requestWith({ query: { q: 'bob' } }));
    expect(response.status).toBe(200);
    expect(response.body).toEqual([{ id: '00000000-0000-7000-8000-000000000002', displayName: 'Bob' }]);
  });

  it('includes the callers own email in their own match', async () => {
    const response = await getUsers(makeDeps(), requestWith({ query: { q: 'alice' } }));
    expect(response.body).toEqual([
      { id: '00000000-0000-7000-8000-000000000001', displayName: 'Alice', email: 'alice@example.com' },
    ]);
  });

  it('rejects a limit outside range with 400', async () => {
    const response = await getUsers(makeDeps(), requestWith({ query: { limit: '0' } }));
    expect(response.status).toBe(400);
  });
});

describe('contacts (D-120: the friend list)', () => {
  const BOB = '00000000-0000-7000-8000-000000000002';

  it('POST /contacts sends a request: nobody is a contact until they accept', async () => {
    const deps = makeDeps();
    const added = await postContacts(deps, requestWith({ body: { contactId: BOB } }));
    expect(added.status).toBe(201);
    expect(added.body).toEqual({ contactId: BOB });

    expect((await getContacts(deps, requestWith())).body).toEqual([]);

    // Bob asking back is his yes (the send-accepts-theirs rule).
    await postContacts(deps, requestWith({ headers: asBob, body: { contactId: alice.id } }));

    const listed = await getContacts(deps, requestWith());
    expect(listed.status).toBe(200);
    // FR-1.6 (T19/D3): the person appears, not only their id — the saved
    // contact carries the name identity has for them.
    expect(listed.body).toEqual([
      {
        contactId: BOB,
        displayName: 'Bob',
        avatarUrl: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ]);
  });

  it('adding the same contact twice is idempotent', async () => {
    const deps = makeDeps();
    await postContacts(deps, requestWith({ body: { contactId: BOB } }));
    await postContacts(deps, requestWith({ body: { contactId: BOB } }));
    const outgoing = await deps.requests.listPending(alice.id, 'outgoing');
    expect(outgoing.ok && outgoing.value).toHaveLength(1);
  });

  it('DELETE /contacts/:id unfriends', async () => {
    const deps = makeDeps();
    await postContacts(deps, requestWith({ body: { contactId: BOB } }));
    await postContacts(deps, requestWith({ headers: asBob, body: { contactId: alice.id } }));

    const removed = await deleteContact(deps, requestWith({ params: { id: BOB } }));
    expect(removed.status).toBe(204);
    expect((await getContacts(deps, requestWith())).body).toEqual([]);
  });

  it('DELETE /contacts/:id also withdraws my own pending request', async () => {
    const deps = makeDeps();
    await postContacts(deps, requestWith({ body: { contactId: BOB } }));

    await deleteContact(deps, requestWith({ params: { id: BOB } }));

    const outgoing = await deps.requests.listPending(alice.id, 'outgoing');
    expect(outgoing.ok && outgoing.value).toEqual([]);
  });

  it('rejects an empty contactId body with 400', async () => {
    const response = await postContacts(makeDeps(), requestWith({ body: { contactId: '' } }));
    expect(response.status).toBe(400);
  });

  it('returns 401 with no token on every contacts route', async () => {
    const deps = makeDeps();
    const noAuth = requestWith({ headers: {} });
    expect((await getContacts(deps, noAuth)).status).toBe(401);
    expect(
      (await postContacts(deps, { ...noAuth, body: { contactId: '00000000-0000-7000-8000-000000000002' } }))
        .status,
    ).toBe(401);
    expect(
      (await deleteContact(deps, { ...noAuth, params: { id: '00000000-0000-7000-8000-000000000002' } }))
        .status,
    ).toBe(401);
  });
});
