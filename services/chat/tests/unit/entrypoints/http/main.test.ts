import { fixedClock, ok } from '@ott/kernel';
import { describe, expect, it } from 'vitest';
import { createHandler, type ApiGatewayHttpEvent } from '@chat/entrypoints/http/main.js';
import type { VerifyAccessToken } from '@ott/platform/http';
import type { ChatDeps } from '@chat/adapters/inbound/http/types.js';
import {
  FakeConversationRepository,
  FakeMembershipRepository,
  FakeMessageRepository,
  withTransaction,
} from '@chat/tests/unit/fakes.js';
import { FakeBlockChecker, FakeFriendshipChecker } from '@chat/tests/unit/people-fakes.js';

const clock = fixedClock(new Date('2026-01-01T00:00:00.000Z'));

const verifyAsAlice: VerifyAccessToken = async () =>
  ok({ userId: '00000000-0000-7000-8000-000000000001', email: 'alice@example.com' });

function makeDeps(): ChatDeps {
  return withTransaction({
    conversations: new FakeConversationRepository(),
    memberships: new FakeMembershipRepository(),
    messages: new FakeMessageRepository(),
    clock,
    verifyAccessToken: verifyAsAlice,
  });
}

async function seedGroupOwnedByAlice(deps: ChatDeps): Promise<void> {
  const conversation = await deps.conversations.createGroup(
    '0192f1a4-7b3c-7d2e-8f00-00000000c001',
    { value: 'Study Group' },
    '00000000-0000-7000-8000-000000000001',
    clock.now(),
  );
  if (!conversation.ok) throw new Error('setup failed');
  await deps.memberships.add(
    '0192f1a4-7b3c-7d2e-8f00-00000000c001',
    '00000000-0000-7000-8000-000000000001',
    { value: 'owner' },
    1,
    clock.now(),
  );
  if (deps.conversations instanceof FakeConversationRepository) {
    deps.conversations.seedMember(
      '0192f1a4-7b3c-7d2e-8f00-00000000c001',
      '00000000-0000-7000-8000-000000000001',
    );
  }
}

function event(overrides: Partial<ApiGatewayHttpEvent>): ApiGatewayHttpEvent {
  return {
    rawPath: '/api/v1/conversations',
    headers: { authorization: 'Bearer alice-token' },
    requestContext: { http: { method: 'GET' } },
    ...overrides,
  };
}

describe('createHandler', () => {
  it('dispatches GET /api/v1/conversations', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({}));
    expect(result.statusCode).toBe(200);
  });

  it('returns 401 with no authorization header', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ headers: {} }));
    expect(result.statusCode).toBe(401);
  });

  it('answers a CORS preflight with 204, unauthenticated (D-127)', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(event({ headers: {}, requestContext: { http: { method: 'OPTIONS' } } }));
    expect(result.statusCode).toBe(204);
    expect(result.body).toBeUndefined();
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

  it('extracts path parameters for a nested dynamic route', async () => {
    const deps = makeDeps();
    await seedGroupOwnedByAlice(deps);
    const handler = createHandler(deps);

    const result = await handler(
      event({
        rawPath: '/api/v1/conversations/0192f1a4-7b3c-7d2e-8f00-00000000c001/messages',
        requestContext: { http: { method: 'GET' } },
      }),
    );
    expect(result.statusCode).toBe(200);
  });

  it('parses a JSON body for PATCH', async () => {
    const deps = makeDeps();
    await seedGroupOwnedByAlice(deps);
    const handler = createHandler(deps);

    const result = await handler(
      event({
        rawPath: '/api/v1/conversations/0192f1a4-7b3c-7d2e-8f00-00000000c001',
        requestContext: { http: { method: 'PATCH' } },
        body: JSON.stringify({ name: 'Renamed' }),
      }),
    );
    expect(result.statusCode).toBe(204);
  });

  it('returns 400 for a malformed JSON body', async () => {
    const handler = createHandler(makeDeps());
    const result = await handler(
      event({
        rawPath: '/api/v1/conversations',
        requestContext: { http: { method: 'POST' } },
        body: '{not json',
      }),
    );
    expect(result.statusCode).toBe(400);
  });

  it('decodes a base64-encoded body', async () => {
    const handler = createHandler({
      ...makeDeps(),
      blocks: new FakeBlockChecker(),
      friends: new FakeFriendshipChecker().befriend(
        '00000000-0000-7000-8000-000000000001',
        '00000000-0000-7000-8000-000000000002',
      ),
    });
    const body = Buffer.from(
      JSON.stringify({ kind: 'direct', userId: '00000000-0000-7000-8000-000000000002' }),
    ).toString('base64');

    const result = await handler(
      event({
        rawPath: '/api/v1/conversations',
        requestContext: { http: { method: 'POST' } },
        body,
        isBase64Encoded: true,
      }),
    );
    expect(result.statusCode).toBe(201);
  });

  it("answers 500 in this API's error envelope when a dependency throws unexpectedly", async () => {
    const conversations = new FakeConversationRepository();
    conversations.listForUser = (): never => {
      throw new Error('connection reset');
    };
    const deps: ChatDeps = { ...makeDeps(), conversations };
    const handler = createHandler(deps);

    const result = await handler(event({}));
    expect(result.statusCode).toBe(500);
    expect(JSON.parse(result.body ?? '{}')).toEqual({
      error: { code: 'INTERNAL', message: 'internal error' },
    });
  });
});
