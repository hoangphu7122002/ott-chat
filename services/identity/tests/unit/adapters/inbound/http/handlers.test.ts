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
import { FakeContactRepository, FakeProfileRepository } from '@identity/tests/unit/fakes.js';

const email = createEmail('alice@example.com');
const displayName = createDisplayName('Alice');
if (!email.ok || !displayName.ok) throw new Error('setup failed');

const alice: Profile = {
  id: 'user-1',
  email: email.value,
  displayName: displayName.value,
  avatarUrl: null,
  deletedAt: null,
};

const otherEmail = createEmail('bob@example.com');
const otherName = createDisplayName('Bob');
if (!otherEmail.ok || !otherName.ok) throw new Error('setup failed');

const bob: Profile = {
  id: 'user-2',
  email: otherEmail.value,
  displayName: otherName.value,
  avatarUrl: null,
  deletedAt: null,
};

/** Always succeeds as `user-1` — most tests authenticate as Alice. */
const verifyAsAlice: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: 'user-1', email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

function makeDeps(overrides: Partial<IdentityDeps> = {}): IdentityDeps {
  return {
    profiles: new FakeProfileRepository([alice, bob]),
    // T10 — what `identity.profiles` answers for the ids these tests save.
    contacts: new FakeContactRepository({ 'user-2': 'Bob' }),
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
      id: 'user-1',
      email: 'alice@example.com',
      displayName: 'Alice',
      avatarUrl: null,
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

    const after = await deps.profiles.findById('user-1');
    expect(after.ok && after.value.displayName.value).toBe('Alicia');
  });

  it('never lets the caller touch another profile: the target is always the caller, so 403 cannot arise here', async () => {
    const deps = makeDeps();
    await patchMe(deps, requestWith({ body: { displayName: 'Mallory' } }));

    // Bob (user-2) is untouched no matter what Alice's token authorises her to rename.
    const bobAfter = await deps.profiles.findById('user-2');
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
    expect(response.body).toEqual([{ id: 'user-2', displayName: 'Bob' }]);
  });

  it('includes the callers own email in their own match', async () => {
    const response = await getUsers(makeDeps(), requestWith({ query: { q: 'alice' } }));
    expect(response.body).toEqual([{ id: 'user-1', displayName: 'Alice', email: 'alice@example.com' }]);
  });

  it('rejects a limit outside range with 400', async () => {
    const response = await getUsers(makeDeps(), requestWith({ query: { limit: '0' } }));
    expect(response.status).toBe(400);
  });
});

describe('contacts', () => {
  it('adds then lists a contact', async () => {
    const deps = makeDeps();
    const added = await postContacts(deps, requestWith({ body: { contactId: 'user-2' } }));
    expect(added.status).toBe(201);

    const listed = await getContacts(deps, requestWith());
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([
      // T10 — the saved contact carries the name identity has for them, so the
      // list is not a column of UUIDs beside a search result that reads right.
      { contactId: 'user-2', createdAt: '2026-01-01T00:00:00.000Z', displayName: 'Bob' },
    ]);
  });

  it('adding the same contact twice is idempotent', async () => {
    const deps = makeDeps();
    await postContacts(deps, requestWith({ body: { contactId: 'user-2' } }));
    await postContacts(deps, requestWith({ body: { contactId: 'user-2' } }));

    const listed = await getContacts(deps, requestWith());
    expect((listed.body as unknown[]).length).toBe(1);
  });

  it('removes a contact', async () => {
    const deps = makeDeps();
    await postContacts(deps, requestWith({ body: { contactId: 'user-2' } }));

    const removed = await deleteContact(deps, requestWith({ params: { id: 'user-2' } }));
    expect(removed.status).toBe(204);

    const listed = await getContacts(deps, requestWith());
    expect(listed.body).toEqual([]);
  });

  it('rejects an empty contactId body with 400', async () => {
    const response = await postContacts(makeDeps(), requestWith({ body: { contactId: '' } }));
    expect(response.status).toBe(400);
  });

  it('returns 401 with no token on every contacts route', async () => {
    const deps = makeDeps();
    const noAuth = requestWith({ headers: {} });
    expect((await getContacts(deps, noAuth)).status).toBe(401);
    expect((await postContacts(deps, { ...noAuth, body: { contactId: 'user-2' } })).status).toBe(401);
    expect((await deleteContact(deps, { ...noAuth, params: { id: 'user-2' } })).status).toBe(401);
  });
});
