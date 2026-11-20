import { fixedClock, ok } from '@ott/kernel';
import { describe, expect, it, vi } from 'vitest';
import { createHandler, type ApiGatewayHttpEvent } from '@identity/entrypoints/http/main.js';
import type { VerifyAccessToken } from '@ott/platform/http';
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
  FakeOutboxRelayTrigger,
  FakeProfileRepository,
} from '@identity/tests/unit/fakes.js';

const email = createEmail('alice@example.com');
const displayName = createDisplayName('Alice');
if (!email.ok || !displayName.ok) throw new Error('setup failed');

const alice: Profile = {
  id: 'user-1',
  email: email.value,
  displayName: displayName.value,
  avatarUrl: null,
  coverUrl: null,
  showReadReceipts: true,
  showLastSeen: true,
  deletedAt: null,
};

const verifyAsAlice: VerifyAccessToken = async () => ok({ userId: 'user-1', email: 'alice@example.com' });

function makeDeps(): IdentityDeps {
  return {
    profiles: new FakeProfileRepository([alice]),
    requests: new FakeFriendRequestRepository(),
    blocks: new FakeBlockRepository(),
    admins: new FakeAdminDirectory(),
    adminAccounts: new FakeAdminAccountRepository(),
    deletions: new FakeAccountDeletionRepository(),
    clock: fixedClock(new Date('2026-01-01T00:00:00.000Z')),
    verifyAccessToken: verifyAsAlice,
  };
}

function event(overrides: Partial<ApiGatewayHttpEvent>): ApiGatewayHttpEvent {
  return {
    rawPath: '/api/v1/me',
    headers: { authorization: 'Bearer alice-token' },
    requestContext: { http: { method: 'GET' } },
    ...overrides,
  };
}

describe('createHandler', () => {
  it('dispatches GET /api/v1/me to the getMe handler', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({}));
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '{}')).toEqual({
      id: 'user-1',
      email: 'alice@example.com',
      displayName: 'Alice',
      avatarUrl: null,
      coverUrl: null,
      showReadReceipts: true,
      showLastSeen: true,
    });
  });

  it('returns 401 with no authorization header', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ headers: {} }));
    expect(result.statusCode).toBe(401);
  });

  it('returns 404 for a path outside /api/v1', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ rawPath: '/health' }));
    expect(result.statusCode).toBe(404);
  });

  it('returns 404 for an unknown /api/v1 route', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ rawPath: '/api/v1/nope' }));
    expect(result.statusCode).toBe(404);
  });

  it('extracts a path parameter and dispatches DELETE /api/v1/contacts/:id', async () => {
    const deps = makeDeps();
    // A path id must be a UUID — anything else is a 400 before the handler runs.
    const contactId = '0192f1a4-7b3c-7d2e-8f00-00000000a002';
    await deps.requests.create('0192f1a4-7b3c-7d2e-8f00-00000000f001', 'user-1', contactId, new Date());
    const handler = createHandler(deps);

    const result = await handler(
      event({ rawPath: `/api/v1/contacts/${contactId}`, requestContext: { http: { method: 'DELETE' } } }),
    );
    expect(result.statusCode).toBe(204);

    const pending = await deps.requests.listPending('user-1', 'outgoing');
    expect(pending.ok && pending.value).toEqual([]);
  });

  it('parses a JSON body for PATCH /api/v1/me', async () => {
    const deps = makeDeps();
    const handler = createHandler(deps);

    const result = await handler(
      event({
        rawPath: '/api/v1/me',
        requestContext: { http: { method: 'PATCH' } },
        body: JSON.stringify({ displayName: 'Alicia' }),
      }),
    );
    expect(result.statusCode).toBe(204);

    const after = await deps.profiles.findById('user-1');
    expect(after.ok && after.value.displayName.value).toBe('Alicia');
  });

  it('returns 400 for a malformed JSON body', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(
      event({ rawPath: '/api/v1/me', requestContext: { http: { method: 'PATCH' } }, body: '{not json' }),
    );
    expect(result.statusCode).toBe(400);
  });

  it('decodes a base64-encoded body', async () => {
    const deps = makeDeps();
    const handler = createHandler(deps);
    const body = Buffer.from(JSON.stringify({ displayName: 'Alicia' })).toString('base64');

    const result = await handler(
      event({
        rawPath: '/api/v1/me',
        requestContext: { http: { method: 'PATCH' } },
        body,
        isBase64Encoded: true,
      }),
    );
    expect(result.statusCode).toBe(204);
  });

  it('forwards query string parameters for GET /api/v1/users', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ rawPath: '/api/v1/users', queryStringParameters: { q: 'alice' } }));
    expect(result.statusCode).toBe(200);
    expect(JSON.parse(result.body ?? '[]')).toEqual([
      { id: 'user-1', displayName: 'Alice', email: 'alice@example.com' },
    ]);
  });

  it("answers 500 in this API's error envelope when a dependency throws unexpectedly", async () => {
    const deps: IdentityDeps = {
      ...makeDeps(),
      profiles: {
        findById: () => {
          throw new Error('connection reset');
        },
        findByEmailOrName: async () => ok([]),
        findByIds: async () => ok([]),
        updateDisplayName: async () => ok(undefined),
        updateAvatar: async () => ok(undefined),
        updateCover: async () => ok(undefined),
        updatePrivacy: async () => ok(undefined),
      },
    };
    const handler = createHandler(deps);

    const result = await handler(event({}));
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body ?? '{}')).toEqual({
      error: { code: 'INTERNAL', message: 'internal error' },
    });
  });
});

/**
 * D-165: identity's outbox rows come from triggers, so the entrypoint wakes the
 * relay after any request that may have written, once the work is done, and
 * never lets the wake change the answer.
 */
describe('createHandler: waking the outbox relay (D-165)', () => {
  const patchMe = (body: unknown): ApiGatewayHttpEvent =>
    event({
      rawPath: '/api/v1/me',
      requestContext: { http: { method: 'PATCH' } },
      body: JSON.stringify(body),
    });

  it('wakes it once, after the change is stored, for a successful write', async () => {
    const deps = makeDeps();
    const relay = new FakeOutboxRelayTrigger({ observe: () => deps.profiles.findById('user-1') });
    const handler = createHandler({ ...deps, outboxRelay: relay });

    const result = await handler(patchMe({ displayName: 'Alicia' }));

    expect(result.statusCode).toBe(204);
    expect(relay.wakes).toBe(1);
    const seen = (await relay.observed[0]) as Awaited<ReturnType<typeof deps.profiles.findById>>;
    expect(seen.ok && seen.value.displayName.value).toBe('Alicia');
  });

  it('does not wake it for a read', async () => {
    const relay = new FakeOutboxRelayTrigger();
    const handler = createHandler({ ...makeDeps(), outboxRelay: relay });

    const result = await handler(event({}));

    expect(result.statusCode).toBe(200);
    expect(relay.wakes).toBe(0);
  });

  it('does not wake it for a write refused before it wrote (4xx)', async () => {
    const relay = new FakeOutboxRelayTrigger();
    const handler = createHandler({ ...makeDeps(), outboxRelay: relay });

    expect((await handler(patchMe({ displayName: '' }))).statusCode).toBe(400);
    expect((await handler({ ...patchMe({ displayName: 'Alicia' }), headers: {} })).statusCode).toBe(401);

    expect(relay.wakes).toBe(0);
  });

  it('wakes it when a write fails with a 5xx, which may have committed part of it', async () => {
    const deps = makeDeps();
    const relay = new FakeOutboxRelayTrigger();
    const handler = createHandler({
      ...deps,
      profiles: { ...deps.profiles, updateDisplayName: () => Promise.reject(new Error('boom')) } as never,
      outboxRelay: relay,
    });
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined);

    const result = await handler(patchMe({ displayName: 'Alicia' }));
    quiet.mockRestore();

    expect(result.statusCode).toBe(500);
    expect(relay.wakes).toBe(1);
  });

  it('a wake that throws does not change the answer', async () => {
    const relay = new FakeOutboxRelayTrigger({ fail: true });
    const handler = createHandler({ ...makeDeps(), outboxRelay: relay });

    const result = await handler(patchMe({ displayName: 'Alicia' }));

    expect(result.statusCode).toBe(204);
    expect(relay.wakes).toBe(1);
  });

  it('works unchanged where there is no relay to wake (local dev, tests)', async () => {
    const result = await createHandler(makeDeps())(patchMe({ displayName: 'Alicia' }));
    expect(result.statusCode).toBe(204);
  });
});
