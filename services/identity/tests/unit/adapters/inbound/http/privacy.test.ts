import { appError, err, ErrorCode, fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { getMe, patchMe } from '@identity/adapters/inbound/http/handlers.js';
import { getUser } from '@identity/adapters/inbound/http/handlers/people.js';
import { parseUpdateMeBody } from '@identity/adapters/inbound/http/translate/request.js';
import type { IdentityDeps } from '@identity/adapters/inbound/http/types.js';
import type { HttpRequest, VerifyAccessToken } from '@ott/platform/http';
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

const ME = '00000000-0000-7000-8000-000000000001';
const OTHER = '00000000-0000-7000-8000-000000000002';

const profileOf = (id: string, name: string, mail: string): Profile => {
  const email = createEmail(mail);
  const displayName = createDisplayName(name);
  if (!email.ok || !displayName.ok) throw new Error('setup failed');
  return {
    id,
    email: email.value,
    displayName: displayName.value,
    avatarUrl: null,
    coverUrl: null,
    showReadReceipts: true,
    showLastSeen: true,
    deletedAt: null,
  };
};

const verifyAccessToken: VerifyAccessToken = async (token) =>
  token === 'alice-token'
    ? ok({ userId: ME, email: 'alice@example.com' })
    : err(appError(ErrorCode.Unauthorised, 'unknown token'));

const makeDeps = (): IdentityDeps => ({
  profiles: new FakeProfileRepository([
    profileOf(ME, 'Alice', 'alice@example.com'),
    { ...profileOf(OTHER, 'Bob', 'bob@example.com'), showReadReceipts: false, showLastSeen: false },
  ]),
  requests: new FakeFriendRequestRepository(),
  blocks: new FakeBlockRepository(),
  admins: new FakeAdminDirectory(),
  adminAccounts: new FakeAdminAccountRepository(),
  deletions: new FakeAccountDeletionRepository(),
  clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
  verifyAccessToken,
});

const request = (body: unknown, params: Record<string, string> = {}): HttpRequest => ({
  headers: { authorization: 'Bearer alice-token' },
  params,
  query: {},
  body,
});

// FR-3.9, D-173
describe('privacy toggles on /me', () => {
  it('GET /me carries both flags, shared by default', async () => {
    const me = await getMe(makeDeps(), request(undefined));
    expect(me.body).toMatchObject({ showReadReceipts: true, showLastSeen: true });
  });

  it('PATCH /me { showReadReceipts: false } changes only that flag', async () => {
    const deps = makeDeps();
    expect((await patchMe(deps, request({ showReadReceipts: false }))).status).toBe(204);
    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({ showReadReceipts: false, showLastSeen: true, displayName: 'Alice' });
  });

  it('PATCH /me { showLastSeen: false } changes only that flag', async () => {
    const deps = makeDeps();
    expect((await patchMe(deps, request({ showLastSeen: false }))).status).toBe(204);
    const me = await getMe(deps, request(undefined));
    expect(me.body).toMatchObject({ showReadReceipts: true, showLastSeen: false });
  });

  it('refuses a non-boolean with 400', async () => {
    const response = await patchMe(makeDeps(), request({ showLastSeen: 'no' }));
    expect(response.status).toBe(400);
    expect(parseUpdateMeBody({ showReadReceipts: 0 }).ok).toBe(false);
  });

  it('never exposes another person’s flags on their public profile', async () => {
    const response = await getUser(makeDeps(), request(undefined, { id: OTHER }));
    expect(response.body).not.toHaveProperty('showReadReceipts');
    expect(response.body).not.toHaveProperty('showLastSeen');
  });
});
